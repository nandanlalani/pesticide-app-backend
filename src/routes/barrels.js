const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
const canManage = [auth, requireRole('owner', 'inventory')];

// GET /api/barrels
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT b.*, i.name as ingredient_name, i.unit
      FROM barrels b
      JOIN ingredients i ON b.ingredient_id = i.id
      ORDER BY b.quantity DESC, b.barrel_number
    `);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/barrels/by-ingredient/:id — active barrels for FIFO
router.get('/by-ingredient/:id', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM barrels WHERE ingredient_id = $1 AND quantity > 0 ORDER BY barrel_number ASC`,
      [req.params.id]
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/barrels/next-number/:prefix
router.get('/next-number/:prefix', auth, async (req, res) => {
  try {
    const prefix = req.params.prefix;
    const { rows } = await pool.query(
      `SELECT barrel_number FROM barrels WHERE barrel_number LIKE $1`,
      [`${prefix}-%`]
    );
    let max = 0;
    for (const row of rows) {
      const parts = row.barrel_number.split('-');
      const num = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(num) && num > max) max = num;
    }
    const next = String(max + 1).padStart(3, '0');
    res.json({ nextNumber: `${prefix}-${next}` });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/barrels
router.post('/', ...canManage, async (req, res) => {
  const { barrel_number, ingredient_id, quantity } = req.body;
  if (!barrel_number || !ingredient_id || quantity == null) {
    return res.status(400).json({ error: 'barrel_number, ingredient_id and quantity required' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO barrels (barrel_number, ingredient_id, quantity) VALUES ($1, $2, $3) RETURNING id`,
      [barrel_number.trim(), ingredient_id, quantity]
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Barrel number already exists' });
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/barrels/:id
router.put('/:id', ...canManage, async (req, res) => {
  const { barrel_number, ingredient_id, quantity } = req.body;
  try {
    await pool.query(
      `UPDATE barrels SET barrel_number=$1, ingredient_id=$2, quantity=$3 WHERE id=$4`,
      [barrel_number.trim(), ingredient_id, quantity, req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Barrel number already exists' });
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/barrels/:id
router.delete('/:id', ...canManage, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id FROM order_barrels WHERE barrel_id = $1 LIMIT 1`, [req.params.id]
    );
    if (rows.length > 0) {
      return res.status(400).json({ error: 'Cannot delete — this barrel has been used in orders. Set its quantity to 0 instead.' });
    }
    await pool.query(`DELETE FROM barrels WHERE id=$1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/barrels/empty/:ingredientId — delete all empty barrels for an ingredient
router.delete('/empty/:ingredientId', ...canManage, async (req, res) => {
  try {
    const { rows: empties } = await pool.query(
      `SELECT id FROM barrels WHERE ingredient_id = $1 AND quantity <= 0`,
      [req.params.ingredientId]
    );
    let deleted = 0, skipped = 0;
    for (const b of empties) {
      const { rows: used } = await pool.query(
        `SELECT id FROM order_barrels WHERE barrel_id = $1 LIMIT 1`, [b.id]
      );
      if (used.length > 0) { skipped++; continue; }
      await pool.query(`DELETE FROM barrels WHERE id=$1`, [b.id]);
      deleted++;
    }
    res.json({ deleted, skipped });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
