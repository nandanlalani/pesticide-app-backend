const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
// Owner and inventory dept can manage ingredients
const canManage = [auth, requireRole('owner', 'inventory')];

// GET /api/ingredients
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM ingredients ORDER BY name`);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/ingredients
router.post('/', ...canManage, async (req, res) => {
  const { name, unit } = req.body;
  if (!name || !unit) return res.status(400).json({ error: 'Name and unit required' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO ingredients (name, unit) VALUES ($1, $2) RETURNING id`,
      [name.trim(), unit.trim()]
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/ingredients/:id
router.put('/:id', ...canManage, async (req, res) => {
  const { name, unit } = req.body;
  try {
    await pool.query(`UPDATE ingredients SET name=$1, unit=$2 WHERE id=$3`, [name.trim(), unit.trim(), req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/ingredients/:id
router.delete('/:id', ...canManage, async (req, res) => {
  try {
    // Block if barrels still reference this ingredient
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

module.exports = router;
