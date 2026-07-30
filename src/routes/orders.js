const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { sendPush } = require('../push');

const router = express.Router();

// ── GET /api/orders/stats ─────────────────────────────────────────────────────
// Summary stats for the owner dashboard
router.get('/stats', auth, requireRole('owner', 'dispatch'), async (req, res) => {
  try {
    const [ordersRes, lowStockRes, finishedRes] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'pending')    AS pending,
          COUNT(*) FILTER (WHERE status = 'received')   AS received,
          COUNT(*) FILTER (WHERE status = 'in_process') AS in_process,
          COUNT(*) FILTER (WHERE status = 'completed')  AS completed,
          COUNT(*) AS total
        FROM orders
      `),
      pool.query(`
        SELECT COUNT(*) AS count
        FROM ingredients i
        LEFT JOIN barrels b ON b.ingredient_id = i.id
        WHERE i.low_stock_threshold > 0
        GROUP BY i.id
        HAVING COALESCE(SUM(b.quantity), 0) < i.low_stock_threshold
      `),
      pool.query(`SELECT COALESCE(SUM(quantity), 0) AS total FROM finished_goods`),
    ]);
    res.json({
      orders: ordersRes.rows[0],
      low_stock_count: parseInt(lowStockRes.rows.length),
      finished_goods_total: parseInt(finishedRes.rows[0].total),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── GET /api/orders ───────────────────────────────────────────────────────────
// - owner, dispatch: all orders
// - order_dept: only their own
// - user (legacy): only their own
router.get('/', auth, async (req, res) => {
  try {
    const role = req.user.role;
    const isOwnerOrDispatch = role === 'owner' || role === 'dispatch';
    let rows;
    if (isOwnerOrDispatch) {
      ({ rows } = await pool.query(`
        SELECT o.*, r.name as recipe_name, u.full_name as placed_by_name
        FROM orders o
        JOIN recipes r ON o.recipe_id = r.id
        JOIN users u ON o.placed_by = u.id
        ORDER BY o.placed_at DESC
      `));
    } else {
      ({ rows } = await pool.query(`
        SELECT o.*, r.name as recipe_name, u.full_name as placed_by_name
        FROM orders o
        JOIN recipes r ON o.recipe_id = r.id
        JOIN users u ON o.placed_by = u.id
        WHERE o.placed_by = $1
        ORDER BY o.placed_at DESC
      `, [req.user.id]));
    }
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── GET /api/orders/:id/barrels ───────────────────────────────────────────────
router.get('/:id/barrels', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT ob.*, b.barrel_number, i.name as ingredient_name, i.unit
      FROM order_barrels ob
      JOIN barrels b ON ob.barrel_id = b.id
      JOIN ingredients i ON ob.ingredient_id = i.id
      WHERE ob.order_id = $1
      ORDER BY i.name, b.barrel_number
    `, [req.params.id]);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── POST /api/orders/fifo-preview ─────────────────────────────────────────────
// Compute FIFO assignments without committing — used for the barrel plan preview
router.post('/fifo-preview', auth, async (req, res) => {
  const { ingredient_id, ingredient_name, total_needed } = req.body;
  try {
    const assignments = await computeFifo(ingredient_id, ingredient_name, total_needed);
    res.json(assignments);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ── POST /api/orders ──────────────────────────────────────────────────────────
router.post('/', auth, async (req, res) => {
  const { recipe_id, quantity, bottle_size, notes, recipe_items } = req.body;
  if (!recipe_id || !quantity || !bottle_size) {
    return res.status(400).json({ error: 'recipe_id, quantity and bottle_size required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Build FIFO assignments for every ingredient
    const allAssignments = [];
    for (const item of recipe_items) {
      const totalNeeded = item.quantity_per_unit * quantity;
      const assignments = await computeFifo(item.ingredient_id, item.ingredient_name, totalNeeded, client);
      allAssignments.push(...assignments);
    }

    const orderNumber = 'ORD-' + Date.now();
    const placedAt = new Date().toISOString();

    const { rows } = await client.query(
      `INSERT INTO orders (order_number, recipe_id, quantity, bottle_size, placed_by, placed_at, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending') RETURNING id`,
      [orderNumber, recipe_id, quantity, bottle_size, req.user.id, placedAt, notes || '']
    );
    const orderId = rows[0].id;

    for (const a of allAssignments) {
      await client.query(
        `INSERT INTO order_barrels (order_id, barrel_id, ingredient_id, quantity_used) VALUES ($1, $2, $3, $4)`,
        [orderId, a.barrel_id, a.ingredient_id, a.quantity_used]
      );
      await client.query(
        `UPDATE barrels SET quantity = quantity - $1 WHERE id = $2`,
        [a.quantity_used, a.barrel_id]
      );
    }

    await client.query('COMMIT');

    // ── Fire push notifications to all order_dept users (best-effort, after commit) ──
    notifyOrderDept(orderNumber, recipe_id, quantity, bottle_size, notes).catch(() => {});

    res.json({ orderId, orderNumber, placedAt, assignments: allAssignments });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ── PATCH /api/orders/:id/status ──────────────────────────────────────────────
router.patch('/:id/status', auth, requireRole('owner', 'dispatch'), async (req, res) => {
  const { status } = req.body;
  const valid = ['pending', 'received', 'in_process', 'completed'];
  if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Fetch the order before updating so we know what changed
    const { rows: orderRows } = await client.query(
      `SELECT o.*, r.name as recipe_name FROM orders o JOIN recipes r ON o.recipe_id = r.id WHERE o.id = $1`,
      [req.params.id]
    );
    if (orderRows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found' });
    }
    const order = orderRows[0];

    await client.query(`UPDATE orders SET status=$1 WHERE id=$2`, [status, req.params.id]);

    // When an order is marked completed, add the finished bottles to finished_goods stock
    if (status === 'completed' && order.status !== 'completed') {
      await client.query(`
        INSERT INTO finished_goods (recipe_id, bottle_size, quantity)
        VALUES ($1, $2, $3)
        ON CONFLICT (recipe_id, bottle_size)
        DO UPDATE SET quantity = finished_goods.quantity + EXCLUDED.quantity
      `, [order.recipe_id, order.bottle_size, order.quantity]);
    }

    await client.query('COMMIT');
    res.json({ success: true });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ── PUT /api/orders/:id ───────────────────────────────────────────────────────
// Edit quantity, bottle_size, or notes — only allowed when status is pending or received
router.put('/:id', auth, requireRole('owner', 'order_dept'), async (req, res) => {
  const { quantity, bottle_size, notes } = req.body;
  if (!quantity || !bottle_size) {
    return res.status(400).json({ error: 'quantity and bottle_size are required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Fetch the existing order
    const { rows: orderRows } = await client.query(
      `SELECT o.*, r.name AS recipe_name FROM orders o JOIN recipes r ON o.recipe_id = r.id WHERE o.id = $1 FOR UPDATE`,
      [req.params.id]
    );
    if (orderRows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found' });
    }
    const order = orderRows[0];

    if (!['pending', 'received'].includes(order.status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Cannot edit an order with status "${order.status}". Only pending or received orders can be edited.` });
    }

    // Restore all barrel quantities from the original order
    const { rows: oldUsages } = await client.query(
      `SELECT barrel_id, quantity_used FROM order_barrels WHERE order_id = $1`, [req.params.id]
    );
    for (const u of oldUsages) {
      await client.query(`UPDATE barrels SET quantity = quantity + $1 WHERE id = $2`, [u.quantity_used, u.barrel_id]);
    }
    await client.query(`DELETE FROM order_barrels WHERE order_id = $1`, [req.params.id]);

    // Recompute FIFO with the new quantity
    const { rows: recipeItems } = await client.query(
      `SELECT ri.ingredient_id,
              i.name AS ingredient_name,
              ri.quantity_per_unit
       FROM recipe_items ri
       JOIN ingredients i ON i.id = ri.ingredient_id
       WHERE ri.recipe_id = $1`,
      [order.recipe_id]
    );

    const allAssignments = [];
    for (const item of recipeItems) {
      const totalNeeded = item.quantity_per_unit * quantity;
      const assignments = await computeFifo(item.ingredient_id, item.ingredient_name, totalNeeded, client);
      allAssignments.push(...assignments);
    }

    // Deduct barrels
    for (const a of allAssignments) {
      await client.query(
        `INSERT INTO order_barrels (order_id, barrel_id, ingredient_id, quantity_used) VALUES ($1, $2, $3, $4)`,
        [req.params.id, a.barrel_id, a.ingredient_id, a.quantity_used]
      );
      await client.query(`UPDATE barrels SET quantity = quantity - $1 WHERE id = $2`, [a.quantity_used, a.barrel_id]);
    }

    // Update the order row
    await client.query(
      `UPDATE orders SET quantity=$1, bottle_size=$2, notes=$3 WHERE id=$4`,
      [quantity, bottle_size, notes || '', req.params.id]
    );

    await client.query('COMMIT');
    res.json({ success: true, assignments: allAssignments });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ── DELETE /api/orders/:id ────────────────────────────────────────────────────
router.delete('/:id', auth, requireRole('owner'), async (req, res) => {
  const client = await pool.connect();
  try {
    // Check current status before anything else
    const { rows: orderRows } = await client.query(
      `SELECT status FROM orders WHERE id=$1`, [req.params.id]
    );
    if (orderRows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const { status } = orderRows[0];

    // Orders in process cannot be deleted — ingredients are being actively used
    if (status === 'in_process') {
      return res.status(400).json({ error: 'Cannot delete an order that is currently in process.' });
    }

    await client.query('BEGIN');

    // Only restore barrel quantities for orders that were NOT completed.
    // Completed orders mean the ingredients have already been used/produced —
    // restoring the stock would be physically incorrect.
    if (status !== 'completed') {
      const { rows: usages } = await client.query(
        `SELECT barrel_id, quantity_used FROM order_barrels WHERE order_id=$1`, [req.params.id]
      );
      for (const u of usages) {
        await client.query(`UPDATE barrels SET quantity = quantity + $1 WHERE id = $2`, [u.quantity_used, u.barrel_id]);
      }
    }

    await client.query(`DELETE FROM order_barrels WHERE order_id=$1`, [req.params.id]);
    await client.query(`DELETE FROM orders WHERE id=$1`, [req.params.id]);
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ── Push notification helper ──────────────────────────────────────────────────
// Looks up all order_dept + owner push tokens and sends a new-order notification.
async function notifyOrderDept(orderNumber, recipeId, quantity, bottleSize, notes) {
  // Get recipe name
  const { rows: recipeRows } = await pool.query(
    `SELECT name FROM recipes WHERE id = $1`, [recipeId]
  );
  const recipeName = recipeRows[0]?.name || 'Unknown recipe';

  // Get push tokens for order_dept and owner users
  const { rows: tokenRows } = await pool.query(`
    SELECT pt.token
    FROM push_tokens pt
    JOIN users u ON u.id = pt.user_id
    WHERE u.role IN ('order_dept', 'owner')
  `);

  const tokens = tokenRows.map((r) => r.token);
  if (tokens.length === 0) return;

  const body = `${quantity} × ${bottleSize} of ${recipeName}${notes ? ' — ' + notes : ''}`;

  await sendPush(
    tokens,
    `🌿 New Order: ${orderNumber}`,
    body,
    { orderNumber, recipeId, quantity, bottleSize }
  );
}

// ── FIFO helper ───────────────────────────────────────────────────────────────
async function computeFifo(ingredientId, ingredientName, totalNeeded, client) {
  const q = client || pool;
  const { rows: barrels } = await q.query(
    `SELECT * FROM barrels WHERE ingredient_id = $1 AND quantity > 0 ORDER BY barrel_number ASC`,
    [ingredientId]
  );
  const totalAvailable = barrels.reduce((s, b) => s + parseFloat(b.quantity), 0);
  if (totalAvailable < totalNeeded) {
    throw new Error(
      `Insufficient stock for "${ingredientName || 'Ingredient #' + ingredientId}".\n` +
      `Required: ${totalNeeded.toFixed(3)}, Available: ${totalAvailable.toFixed(3)}`
    );
  }
  const assignments = [];
  let remaining = totalNeeded;
  for (const barrel of barrels) {
    if (remaining <= 0) break;
    const take = Math.min(parseFloat(barrel.quantity), remaining);
    assignments.push({ barrel_id: barrel.id, ingredient_id: ingredientId, quantity_used: take });
    remaining -= take;
  }
  return assignments;
}

module.exports = router;
