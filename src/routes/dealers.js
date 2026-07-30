const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

// ── GET /api/dealers ──────────────────────────────────────────────────────────
// Returns all dealers sorted by name
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM dealers ORDER BY name`);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── POST /api/dealers ─────────────────────────────────────────────────────────
// Create a new dealer (owner/dispatch only)
router.post('/', auth, requireRole('owner', 'dispatch'), async (req, res) => {
  const { name, contact, address } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Dealer name is required' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO dealers (name, contact, address, created_at) VALUES ($1, $2, $3, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) RETURNING id`,
      [name.trim(), contact?.trim() || '', address?.trim() || '']
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'Dealer name already exists' });
    }
    res.status(500).json({ error: e.message });
  }
});

// ── PUT /api/dealers/:id ──────────────────────────────────────────────────────
router.put('/:id', auth, requireRole('owner', 'dispatch'), async (req, res) => {
  const { name, contact, address } = req.body;
  try {
    await pool.query(
      `UPDATE dealers SET name=$1, contact=$2, address=$3 WHERE id=$4`,
      [name.trim(), contact?.trim() || '', address?.trim() || '', req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'Dealer name already exists' });
    }
    res.status(500).json({ error: e.message });
  }
});

// ── DELETE /api/dealers/:id ───────────────────────────────────────────────────
router.delete('/:id', auth, requireRole('owner'), async (req, res) => {
  try {
    await pool.query(`DELETE FROM dealers WHERE id=$1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
