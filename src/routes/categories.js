const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
const ownerOnly = [auth, requireRole('owner')];

// GET /api/categories — all authenticated users
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM product_categories ORDER BY sort_order, name`
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/categories — owner only
router.post('/', ...ownerOnly, async (req, res) => {
  const { name, color } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'Category name required' });
  try {
    const { rows: maxRows } = await pool.query(`SELECT COALESCE(MAX(sort_order),0)+1 AS next FROM product_categories`);
    const { rows } = await pool.query(
      `INSERT INTO product_categories (name, color, sort_order)
       VALUES ($1, $2, $3) RETURNING *`,
      [name.trim(), color || '#2E7D32', maxRows[0].next]
    );
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Category already exists' });
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/categories/:id — owner only
router.put('/:id', ...ownerOnly, async (req, res) => {
  const { name, color } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'Category name required' });
  try {
    await pool.query(
      `UPDATE product_categories SET name=$1, color=$2 WHERE id=$3`,
      [name.trim(), color || '#2E7D32', req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Category name already exists' });
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/categories/:id — owner only
router.delete('/:id', ...ownerOnly, async (req, res) => {
  try {
    // Set category_id to NULL for any recipes using this category
    await pool.query(`UPDATE recipes SET category_id=NULL WHERE category_id=$1`, [req.params.id]);
    await pool.query(`DELETE FROM product_categories WHERE id=$1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
