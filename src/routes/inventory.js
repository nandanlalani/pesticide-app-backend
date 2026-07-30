const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

// ── GET /api/inventory/finished-goods ─────────────────────────────────────────
// Returns all finished goods stock with recipe name and category
// Accessible by owner, dispatch, and inventory roles
router.get('/finished-goods', auth, requireRole('owner', 'dispatch', 'inventory'), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        fg.id,
        fg.recipe_id,
        fg.bottle_size,
        fg.quantity,
        r.name   AS recipe_name,
        pc.name  AS category_name,
        pc.color AS category_color
      FROM finished_goods fg
      JOIN recipes r ON fg.recipe_id = r.id
      LEFT JOIN product_categories pc ON r.category_id = pc.id
      ORDER BY r.name, fg.bottle_size
    `);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── GET /api/inventory/dispatch-records ───────────────────────────────────────
// Returns full dispatch history - accessible by owner, dispatch, and inventory roles
router.get('/dispatch-records', auth, requireRole('owner', 'dispatch', 'inventory'), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        dr.*,
        r.name       AS recipe_name,
        u.full_name  AS dispatched_by_name
      FROM dispatch_records dr
      JOIN recipes r ON dr.recipe_id = r.id
      JOIN users u ON dr.dispatched_by = u.id
      ORDER BY dr.dispatched_at DESC
    `);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── POST /api/inventory/dispatch ──────────────────────────────────────────────
// Dispatch finished goods to a dealer and deduct from stock
router.post('/dispatch', auth, requireRole('owner', 'dispatch'), async (req, res) => {
  const { finished_good_id, quantity, dealer_name, notes } = req.body;

  if (!finished_good_id || !quantity || !dealer_name) {
    return res.status(400).json({ error: 'finished_good_id, quantity and dealer_name are required' });
  }
  if (quantity <= 0) {
    return res.status(400).json({ error: 'Quantity must be greater than 0' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Lock the row and check stock
    const { rows } = await client.query(
      `SELECT * FROM finished_goods WHERE id = $1 FOR UPDATE`,
      [finished_good_id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Finished good not found' });
    }
    const fg = rows[0];

    if (fg.quantity < quantity) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Insufficient stock. Available: ${fg.quantity}, Requested: ${quantity}`,
      });
    }

    // Deduct stock
    await client.query(
      `UPDATE finished_goods SET quantity = quantity - $1 WHERE id = $2`,
      [quantity, finished_good_id]
    );

    // Record the dispatch
    const dispatchedAt = new Date().toISOString();
    const { rows: dr } = await client.query(
      `INSERT INTO dispatch_records
        (finished_good_id, recipe_id, bottle_size, quantity, dealer_name, notes, dispatched_by, dispatched_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [finished_good_id, fg.recipe_id, fg.bottle_size, quantity, dealer_name.trim(), notes || '', req.user.id, dispatchedAt]
    );

    await client.query('COMMIT');
    res.json({ success: true, dispatch_id: dr[0].id, dispatched_at: dispatchedAt });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

module.exports = router;
