const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
const canManage = [auth, requireRole('owner', 'formulation')];

// GET /api/recipes
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM recipes ORDER BY name`);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/recipes/:id — full recipe with items (includes ingredient names — for owner)
router.get('/:id', auth, async (req, res) => {
  try {
    const { rows: recipeRows } = await pool.query(`SELECT * FROM recipes WHERE id=$1`, [req.params.id]);
    if (!recipeRows.length) return res.status(404).json({ error: 'Recipe not found' });
    const { rows: items } = await pool.query(`
      SELECT ri.*, i.name as ingredient_name, i.unit as ingredient_unit
      FROM recipe_items ri
      JOIN ingredients i ON ri.ingredient_id = i.id
      WHERE ri.recipe_id = $1
    `, [req.params.id]);
    res.json({ ...recipeRows[0], items });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/recipes/:id/ids-only — items with ingredient IDs only (no names — for formulation dept)
router.get('/:id/ids-only', ...canManage, async (req, res) => {
  try {
    const { rows: recipeRows } = await pool.query(`SELECT * FROM recipes WHERE id=$1`, [req.params.id]);
    if (!recipeRows.length) return res.status(404).json({ error: 'Recipe not found' });
    const { rows: items } = await pool.query(`
      SELECT id, ingredient_id, quantity_per_unit, unit
      FROM recipe_items WHERE recipe_id = $1
    `, [req.params.id]);
    res.json({ ...recipeRows[0], items });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/recipes
router.post('/', ...canManage, async (req, res) => {
  const { name, description, items } = req.body;
  if (!name) return res.status(400).json({ error: 'Recipe name required' });
  if (!items || items.length === 0) return res.status(400).json({ error: 'At least one ingredient required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO recipes (name, description) VALUES ($1, $2) RETURNING id`,
      [name.trim(), description || '']
    );
    const recipeId = rows[0].id;
    for (const item of items) {
      await client.query(
        `INSERT INTO recipe_items (recipe_id, ingredient_id, quantity_per_unit, unit) VALUES ($1, $2, $3, $4)`,
        [recipeId, item.ingredient_id, item.quantity_per_unit, item.unit]
      );
    }
    await client.query('COMMIT');
    res.json({ id: recipeId });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// PUT /api/recipes/:id
router.put('/:id', ...canManage, async (req, res) => {
  const { name, description, items } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE recipes SET name=$1, description=$2 WHERE id=$3`,
      [name.trim(), description || '', req.params.id]
    );
    await client.query(`DELETE FROM recipe_items WHERE recipe_id=$1`, [req.params.id]);
    for (const item of items) {
      await client.query(
        `INSERT INTO recipe_items (recipe_id, ingredient_id, quantity_per_unit, unit) VALUES ($1, $2, $3, $4)`,
        [req.params.id, item.ingredient_id, item.quantity_per_unit, item.unit]
      );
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

// DELETE /api/recipes/:id
router.delete('/:id', ...canManage, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM recipe_items WHERE recipe_id=$1`, [req.params.id]);
    await client.query(`DELETE FROM recipes WHERE id=$1`, [req.params.id]);
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

module.exports = router;
