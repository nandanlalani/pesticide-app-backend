const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
const ownerOnly = [auth, requireRole('owner')];

// GET /api/users — owner only
router.get('/', ...ownerOnly, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, username, full_name, email, phone, role FROM users WHERE role != 'owner' ORDER BY full_name`
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/users — owner only
router.post('/', ...ownerOnly, async (req, res) => {
  const { username, password, full_name, email, phone, role } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  try {
    const hashed = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (username, password, full_name, email, phone, role)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [username.trim(), hashed, full_name || '', email || '', phone || '', role || 'user']
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Username already exists' });
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/users/:id — owner only
router.put('/:id', ...ownerOnly, async (req, res) => {
  const { username, password, full_name, email, phone, role } = req.body;
  try {
    // Only re-hash if a new password was explicitly sent
    let hashed;
    if (password) {
      hashed = await bcrypt.hash(password, 10);
    } else {
      const { rows } = await pool.query(`SELECT password FROM users WHERE id = $1`, [req.params.id]);
      hashed = rows[0]?.password;
    }
    await pool.query(
      `UPDATE users SET username=$1, password=$2, full_name=$3, email=$4, phone=$5, role=$6 WHERE id=$7`,
      [username.trim(), hashed, full_name || '', email || '', phone || '', role || 'user', req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Username already exists' });
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/users/:id — owner only
router.delete('/:id', ...ownerOnly, async (req, res) => {
  try {
    await pool.query(`DELETE FROM users WHERE id=$1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
