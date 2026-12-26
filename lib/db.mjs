// SQLite storage for the kitchen app. The app used to treat an Obsidian vault
// as its database; this module is now the only runtime data store.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { todayISO } from './date.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
export const ROOT = path.join(HERE, '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const DB_FILE = process.env.KITCHEN_DB || path.join(DATA_DIR, 'kitchen.db');
const BACKUP_DIR = process.env.KITCHEN_BACKUP_DIR || path.join(ROOT, 'backups');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'recipe',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'سایر',
  time_min INTEGER,
  servings INTEGER,
  source_url TEXT,
  image_local TEXT,
  image_source TEXT,
  favorite INTEGER NOT NULL DEFAULT 0,
  time_source TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  body_md TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipes_kind ON recipes(kind);
CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category);
CREATE INDEX IF NOT EXISTS idx_recipes_time ON recipes(time_min);
CREATE INDEX IF NOT EXISTS idx_recipes_image_source ON recipes(image_source);

CREATE TABLE IF NOT EXISTS recipe_tags (
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (recipe_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_recipe_tags_tag ON recipe_tags(tag);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_recipe ON recipe_ingredients(recipe_id, position);

CREATE TABLE IF NOT EXISTS recipe_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipe_steps_recipe ON recipe_steps(recipe_id, position);

CREATE VIRTUAL TABLE IF NOT EXISTS recipe_fts USING fts5(
  recipe_id UNINDEXED,
  title,
  summary,
  category,
  tags,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS shopping_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'active',
  purchased_date TEXT,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shopping_sections_kind ON shopping_sections(kind, position);

CREATE TABLE IF NOT EXISTS shopping_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL REFERENCES shopping_sections(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shopping_groups_section ON shopping_groups(section_id, position);

CREATE TABLE IF NOT EXISTS shopping_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL REFERENCES shopping_sections(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES shopping_groups(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  starred INTEGER NOT NULL DEFAULT 0,
  inventory_item_id INTEGER,
  origin TEXT NOT NULL DEFAULT 'manual',
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shopping_items_section ON shopping_items(section_id, group_id, position);
CREATE INDEX IF NOT EXISTS idx_shopping_items_text ON shopping_items(text);

CREATE TABLE IF NOT EXISTS inventory_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL REFERENCES inventory_sections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  props_json TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_items_section ON inventory_items(section_id, position);
CREATE INDEX IF NOT EXISTS idx_inventory_items_name ON inventory_items(name);

CREATE TABLE IF NOT EXISTS depleted_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  props_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_depleted_status ON depleted_items(status, position);
CREATE INDEX IF NOT EXISTS idx_depleted_name ON depleted_items(name);

CREATE TABLE IF NOT EXISTS expense_months (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL UNIQUE,
  start_date TEXT,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS expense_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month_id INTEGER NOT NULL REFERENCES expense_months(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  store TEXT NOT NULL,
  category TEXT NOT NULL,
  item TEXT NOT NULL,
  amount REAL NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expense_rows_month ON expense_rows(month_id, position);

CREATE TABLE IF NOT EXISTS expense_refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month_id INTEGER NOT NULL REFERENCES expense_months(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  amount REAL NOT NULL,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS expense_debts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month_id INTEGER NOT NULL REFERENCES expense_months(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  amount REAL NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,
  paid_date TEXT,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS expense_stored (
  month_id INTEGER PRIMARY KEY REFERENCES expense_months(id) ON DELETE CASCADE,
  by_category_json TEXT NOT NULL DEFAULT '{}',
  total REAL
);

CREATE TABLE IF NOT EXISTS log_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  text TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_log_entries_position ON log_entries(position);

CREATE TABLE IF NOT EXISTS kitchen_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL
);

-- Categories the user taught the app for items that keyword rules could not
-- place. kind 'shop' maps to a fixed shopping group, 'inv' to an inventory
-- section; name is normalizeFa of the item name.
CREATE TABLE IF NOT EXISTS _category_map (
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (name, kind)
);
CREATE INDEX IF NOT EXISTS idx_category_map_kind ON _category_map(kind, category);
`;

let db = null;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const existed = fs.existsSync(DB_FILE);
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const monthCols = db.prepare('PRAGMA table_info(expense_months)').all();
  if (!monthCols.some((c) => c.name === 'start_date')) {
    db.exec('ALTER TABLE expense_months ADD COLUMN start_date TEXT');
  }
  for (const m of db.prepare('SELECT id FROM expense_months WHERE start_date IS NULL').all()) {
    const first = db.prepare('SELECT min(date) AS d FROM expense_rows WHERE month_id = ?').get(m.id);
    if (first?.d) db.prepare('UPDATE expense_months SET start_date = ? WHERE id = ?').run(first.d, m.id);
  }

  const shopCols = db.prepare('PRAGMA table_info(shopping_items)').all();
  if (!shopCols.some((c) => c.name === 'starred')) {
    db.exec('ALTER TABLE shopping_items ADD COLUMN starred INTEGER NOT NULL DEFAULT 0');
  }
  if (!shopCols.some((c) => c.name === 'inventory_item_id')) {
    db.exec('ALTER TABLE shopping_items ADD COLUMN inventory_item_id INTEGER');
  }
  if (!shopCols.some((c) => c.name === 'origin')) {
    db.exec("ALTER TABLE shopping_items ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual'");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_shopping_items_inventory ON shopping_items(inventory_item_id)');

  const debtCols = db.prepare('PRAGMA table_info(expense_debts)').all();
  if (!debtCols.some((c) => c.name === 'paid')) {
    db.exec('ALTER TABLE expense_debts ADD COLUMN paid INTEGER NOT NULL DEFAULT 0');
  }
  if (!debtCols.some((c) => c.name === 'paid_date')) {
    db.exec('ALTER TABLE expense_debts ADD COLUMN paid_date TEXT');
  }

  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', '4');
  db.prepare('INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)').run('created_at', String(Date.now()));
  if (existed) backupDaily(db);
  return db;
}

let nextSavepoint = 0;

/** Run a write transaction. Nested calls roll back to their own savepoint. */
export function tx(fn) {
  const conn = getDb();
  if (conn.isTransaction) {
    const savepoint = `kitchen_${nextSavepoint++}`;
    conn.exec(`SAVEPOINT ${savepoint}`);
    try {
      const result = fn(conn);
      conn.exec(`RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      conn.exec(`ROLLBACK TO ${savepoint}`);
      conn.exec(`RELEASE ${savepoint}`);
      throw error;
    }
  }
  conn.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(conn);
    conn.exec('COMMIT');
    return result;
  } catch (e) {
    try { conn.exec('ROLLBACK'); } catch {}
    throw e;
  }
}

export function closeDb() {
  if (!db) return;
  try { db.close(); } catch {}
  db = null;
}

function backupDaily(conn) {
  try {
    const day = todayISO();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const dest = path.join(BACKUP_DIR, `kitchen-${day}.db`);
    if (!fs.existsSync(dest)) {
      const safe = dest.replace(/'/g, "''");
      conn.exec(`VACUUM INTO '${safe}'`);
    }
    const files = fs.readdirSync(BACKUP_DIR)
      .filter((f) => /^kitchen-\d{4}-\d{2}-\d{2}\.db$/.test(f))
      .sort();
    for (const old of files.slice(0, Math.max(0, files.length - 30))) {
      fs.unlinkSync(path.join(BACKUP_DIR, old));
    }
  } catch (e) {
    console.error('SQLite backup failed:', e.message);
  }
}
