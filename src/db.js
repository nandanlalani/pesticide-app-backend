const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// ── Schema init ───────────────────────────────────────────────────────────────
const initDb = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id          SERIAL PRIMARY KEY,
      username    TEXT UNIQUE NOT NULL,
      password    TEXT NOT NULL,
      full_name   TEXT DEFAULT '',
      email       TEXT DEFAULT '',
      phone       TEXT DEFAULT '',
      role        TEXT DEFAULT 'user'
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id    SERIAL PRIMARY KEY,
      name  TEXT NOT NULL,
      unit  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS barrels (
      id            SERIAL PRIMARY KEY,
      barrel_number TEXT UNIQUE NOT NULL,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      quantity      REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id          SERIAL PRIMARY KEY,
      name        TEXT NOT NULL,
      description TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS recipe_items (
      id                SERIAL PRIMARY KEY,
      recipe_id         INTEGER NOT NULL REFERENCES recipes(id),
      ingredient_id     INTEGER NOT NULL REFERENCES ingredients(id),
      quantity_per_unit REAL NOT NULL,
      unit              TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id           SERIAL PRIMARY KEY,
      order_number TEXT UNIQUE NOT NULL,
      recipe_id    INTEGER NOT NULL REFERENCES recipes(id),
      quantity     INTEGER NOT NULL,
      bottle_size  TEXT NOT NULL,
      placed_by    INTEGER NOT NULL REFERENCES users(id),
      placed_at    TEXT NOT NULL,
      notes        TEXT DEFAULT '',
      status       TEXT DEFAULT 'pending'
    );

    CREATE TABLE IF NOT EXISTS order_barrels (
      id            SERIAL PRIMARY KEY,
      order_id      INTEGER NOT NULL REFERENCES orders(id),
      barrel_id     INTEGER NOT NULL REFERENCES barrels(id),
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      quantity_used REAL NOT NULL
    );
  `);

  // Seed default owner if not present (password: owner123)
  const { rows } = await pool.query(`SELECT id FROM users WHERE username = 'owner'`);
  if (rows.length === 0) {
    const bcrypt = require('bcryptjs');
    const hashed = await bcrypt.hash('owner123', 10);
    await pool.query(
      `INSERT INTO users (username, password, full_name, role) VALUES ($1, $2, $3, $4)`,
      ['owner', hashed, 'Owner', 'owner']
    );
    console.log('✅ Default owner account created (username: owner, password: owner123)');
  }
};

module.exports = { pool, initDb };
