const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
// Owner and inventory dept can manage ingredients
const canManage = [auth, requireRole('owner', 'inventory')];

// GET /api/ingredients
// Returns full ingredient data including low_stock_threshold and current total stock
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT i.*,
             COALESCE(SUM(b.quantity), 0) AS total_stock
      FROM ingredients i
      LEFT JOIN barrels b ON b.ingredient_id = i.id
      GROUP BY i.id
      ORDER BY i.name
    `);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/ingredients/low-stock
// Returns ingredients where total barrel stock is below their threshold (threshold > 0 only)
router.get('/low-stock', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT i.*,
             COALESCE(SUM(b.quantity), 0) AS total_stock
      FROM ingredients i
      LEFT JOIN barrels b ON b.ingredient_id = i.id
      WHERE i.low_stock_threshold > 0
      GROUP BY i.id
      HAVING COALESCE(SUM(b.quantity), 0) < i.low_stock_threshold
      ORDER BY i.name
    `);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/ingredients/anonymous
// Returns ingredients as anonymised codes (ING-A, ING-B, …) for formulation dept.
// Mapping is deterministic: sorted by id, assigned A, B, C, … Z, AA, AB, …
router.get('/anonymous', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT id, unit FROM ingredients ORDER BY id`);
    const result = rows.map((ing, idx) => ({
      id: ing.id,
      unit: ing.unit,
      anon_code: indexToCode(idx),
    }));
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/ingredients
router.post('/', ...canManage, async (req, res) => {
  const { name, unit, low_stock_threshold } = req.body;
  if (!name || !unit) return res.status(400).json({ error: 'Name and unit required' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO ingredients (name, unit, low_stock_threshold) VALUES ($1, $2, $3) RETURNING id`,
      [name.trim(), unit.trim(), parseFloat(low_stock_threshold) || 0]
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/ingredients/:id
router.put('/:id', ...canManage, async (req, res) => {
  const { name, unit, low_stock_threshold } = req.body;
  try {
    await pool.query(
      `UPDATE ingredients SET name=$1, unit=$2, low_stock_threshold=$3 WHERE id=$4`,
      [name.trim(), unit.trim(), parseFloat(low_stock_threshold) || 0, req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/ingredients/:id
router.delete('/:id', ...canManage, async (req, res) => {
  try {
    const { rows: barrels } = await pool.query(
      `SELECT id FROM barrels WHERE ingredient_id = $1 LIMIT 1`, [req.params.id]
    );
    if (barrels.length > 0) {
      return res.status(400).json({ error: 'Cannot delete — barrels are still linked to this ingredient. Remove all its barrels first.' });
    }
    await pool.query(`DELETE FROM recipe_items WHERE ingredient_id=$1`, [req.params.id]);
    await pool.query(`DELETE FROM ingredients WHERE id=$1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Helper: convert 0-based index to letter code A, B, …, Z, AA, AB, … ──────
function indexToCode(n) {
  let code = '';
  n += 1; // 1-based
  while (n > 0) {
    n -= 1;
    code = String.fromCharCode(65 + (n % 26)) + code;
    n = Math.floor(n / 26);
  }
  return `ING-${code}`;
}

module.exports = router;
