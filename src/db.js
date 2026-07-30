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
      unit  TEXT NOT NULL,
      low_stock_threshold REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS barrels (
      id            SERIAL PRIMARY KEY,
      barrel_number TEXT UNIQUE NOT NULL,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      quantity      REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS product_categories (
      id         SERIAL PRIMARY KEY,
      name       TEXT UNIQUE NOT NULL,
      color      TEXT DEFAULT '#2E7D32',
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id          SERIAL PRIMARY KEY,
      name        TEXT NOT NULL,
      description TEXT DEFAULT '',
      category_id INTEGER REFERENCES product_categories(id) ON DELETE SET NULL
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

    CREATE TABLE IF NOT EXISTS push_tokens (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token      TEXT NOT NULL,
      platform   TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      UNIQUE (user_id, token)
    );

    CREATE TABLE IF NOT EXISTS dealers (      id         SERIAL PRIMARY KEY,
      name       TEXT UNIQUE NOT NULL,
      contact    TEXT DEFAULT '',
      address    TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );

    CREATE TABLE IF NOT EXISTS finished_goods (
      id          SERIAL PRIMARY KEY,
      recipe_id   INTEGER NOT NULL REFERENCES recipes(id),
      bottle_size TEXT NOT NULL,
      quantity    INTEGER NOT NULL DEFAULT 0,
      UNIQUE (recipe_id, bottle_size)
    );

    CREATE TABLE IF NOT EXISTS dispatch_records (
      id              SERIAL PRIMARY KEY,
      finished_good_id INTEGER NOT NULL REFERENCES finished_goods(id),
      recipe_id       INTEGER NOT NULL REFERENCES recipes(id),
      bottle_size     TEXT NOT NULL,
      quantity        INTEGER NOT NULL,
      dealer_name     TEXT NOT NULL,
      notes           TEXT DEFAULT '',
      dispatched_by   INTEGER NOT NULL REFERENCES users(id),
      dispatched_at   TEXT NOT NULL
    );
  `);

  // Add category_id column to recipes if it doesn't exist (migration for existing DBs)
  await pool.query(`
    ALTER TABLE recipes ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES product_categories(id) ON DELETE SET NULL;
  `);

  // Add low_stock_threshold to ingredients if it doesn't exist
  await pool.query(`
    ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS low_stock_threshold REAL DEFAULT 0;
  `);

  // Seed default product categories
  const defaultCategories = [
    { name: 'Insecticides',        color: '#BF360C', sort_order: 1 },
    { name: 'Fungicides',          color: '#1565C0', sort_order: 2 },
    { name: 'Herbicides',          color: '#2E7D32', sort_order: 3 },
    { name: 'AntiViral',           color: '#6A1B9A', sort_order: 4 },
    { name: 'PGRs/PGPs',           color: '#00695C', sort_order: 5 },
    { name: 'Surfactant',          color: '#E65100', sort_order: 6 },
    { name: 'Granules',            color: '#795548', sort_order: 7 },
    { name: 'Special Application', color: '#AD1457', sort_order: 8 },
  ];
  for (const cat of defaultCategories) {
    await pool.query(
      `INSERT INTO product_categories (name, color, sort_order)
       VALUES ($1, $2, $3)
       ON CONFLICT (name) DO NOTHING`,
      [cat.name, cat.color, cat.sort_order]
    );
  }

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
