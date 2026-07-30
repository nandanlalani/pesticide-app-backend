require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { initDb } = require('./db');

const app = express();

app.use(cors());
app.use(express.json());

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/auth',        require('./routes/auth'));
app.use('/api/users',       require('./routes/users'));
app.use('/api/ingredients', require('./routes/ingredients'));
app.use('/api/barrels',     require('./routes/barrels'));
app.use('/api/recipes',     require('./routes/recipes'));
app.use('/api/orders',      require('./routes/orders'));
app.use('/api/categories',  require('./routes/categories'));
app.use('/api/inventory',   require('./routes/inventory'));
app.use('/api/dealers',     require('./routes/dealers'));
app.use('/api/push-tokens', require('./routes/pushTokens'));

// Health check — Render pings this to keep the service alive
app.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// 404 fallback
app.use((req, res) => res.status(404).json({ error: 'Route not found' }));

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🌿 AgroChem API running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('❌ Failed to initialise database:', err.message);
    process.exit(1);
  });
