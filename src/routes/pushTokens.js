const express = require('express');
const { pool } = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();

// ── POST /api/push-tokens ─────────────────────────────────────────────────────
// Register or refresh the Expo push token for the authenticated user.
// Called each time the app starts and obtains/refreshes a token.
router.post('/', auth, async (req, res) => {
  const { token, platform } = req.body;
  if (!token || !token.startsWith('ExponentPushToken[')) {
    return res.status(400).json({ error: 'Invalid Expo push token format' });
  }
  try {
    await pool.query(
      `INSERT INTO push_tokens (user_id, token, platform, updated_at)
       VALUES ($1, $2, $3, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
       ON CONFLICT (user_id, token)
       DO UPDATE SET platform = EXCLUDED.platform,
                     updated_at = EXCLUDED.updated_at`,
      [req.user.id, token, platform || '']
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── DELETE /api/push-tokens ───────────────────────────────────────────────────
// Remove the token on logout so the user stops receiving notifications.
router.delete('/', auth, async (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'Token required' });
  try {
    await pool.query(
      `DELETE FROM push_tokens WHERE user_id = $1 AND token = $2`,
      [req.user.id, token]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
