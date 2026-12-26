// User-taught categories. When keyword rules cannot place an item and the user
// picks a category once, the mapping is stored in _category_map and consulted
// first on every later add. Two kinds exist because shopping groups and
// inventory sections are separate taxonomies: 'shop' → SHOP_GROUPS,
// 'inv' → inventory_sections.
import { normalizeFa } from './categorize.mjs';
import { todayISO } from './date.mjs';

const KINDS = new Set(['shop', 'inv']);

const validKind = (kind) => KINDS.has(kind);

/** Learned category for a name, or null. Safe on any open connection. */
export function getLearned(conn, name, kind) {
  if (!validKind(kind)) return null;
  const key = normalizeFa(name);
  if (!key) return null;
  const row = conn.prepare('SELECT category FROM _category_map WHERE name = ? AND kind = ?').get(key, kind);
  return row?.category || null;
}

/** Insert or overwrite a learned mapping. Returns true when stored. */
export function learnCategory(conn, name, kind, category) {
  const key = normalizeFa(name);
  const cat = String(category || '').trim();
  if (!key || !cat || !validKind(kind)) return false;
  conn.prepare(`
    INSERT INTO _category_map(name, kind, category, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(name, kind) DO UPDATE SET category = excluded.category, updated_at = excluded.updated_at
  `).run(key, kind, cat, todayISO());
  return true;
}

/** Remove a learned mapping. Returns true when a row was deleted. */
export function forgetCategory(conn, name, kind) {
  if (!validKind(kind)) return false;
  const key = normalizeFa(name);
  if (!key) return false;
  const changes = conn.prepare('DELETE FROM _category_map WHERE name = ? AND kind = ?').run(key, kind).changes;
  return Number(changes) > 0;
}

/** All learned mappings (optionally one kind), sorted for display. */
export function allLearned(conn, kind = null) {
  if (kind) {
    if (!validKind(kind)) throw new Error('نوع دسته نامعتبر است');
    return conn.prepare('SELECT name, kind, category, updated_at AS updatedAt FROM _category_map WHERE kind = ? ORDER BY name').all(kind);
  }
  return conn.prepare('SELECT name, kind, category, updated_at AS updatedAt FROM _category_map ORDER BY kind, name').all();
}
