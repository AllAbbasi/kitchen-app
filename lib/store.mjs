// SQLite-backed data layer of the local server.
import { getDb, tx } from './db.mjs';
import { todayISO, toFaDigits, toLatinDigits, daysBetween } from './date.mjs';
import {
  classifyShopGroup,
  currentSection,
  inferInventorySection as inferInventorySectionKeywords,
  isEssentialItem,
  SHOP_GROUPS,
  INVENTORY_SECTIONS,
} from './categorize.mjs';
import * as learnings from './learnings.mjs';
import { indexIngredients } from '../catalogue/recipe-match.mjs';

const db = () => getDb();

// ---------------------------------------------------------------- helpers

const money = (n) => toFaDigits(Number(n).toFixed(2));
const parseMoney = (s) => Number(toLatinDigits(String(s)).replace(/[^\d.\-]/g, '')) || 0;
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const propNorm = (s) => String(s || '').replace(/[\u200c\u2066-\u2069\s]/g, '').trim();
const baseItemName = (text) => String(text || '').split(/\s+—\s+/)[0].trim();
const json = (v, fallback = {}) => {
  try { return JSON.parse(v); } catch { return fallback; }
};

function maxPos(conn, sql, ...args) {
  const row = conn.prepare(sql).get(...args);
  return row && row.n != null ? Number(row.n) : -1;
}

// ---------------------------------------------------------------- shopping

const SHOP_SECTION = 'لیست خرید';
const LOW_PROP = 'در حال اتمام';

function shopGroupForInventory(section) {
  const current = currentSection(section);
  return SHOP_GROUPS.includes(current) ? current : 'خانه و نظافت';
}

function splitShop(text) {
  const props = {};
  const label = String(text || '').replace(/\[(یادداشت|لینک)::\s*([^\]]*)\]/g, (m, k, v) => {
    props[k] = String(v).trim();
    return '';
  }).replace(/\s*[—–-]\s*$/, '').replace(/\s+/g, ' ').trim();
  return { label, note: props['یادداشت'] || '', link: props['لینک'] || '' };
}

function shopLine(text, { note = '', link = '' } = {}) {
  const { label } = splitShop(text);
  const props = [];
  if (note) props.push(`[یادداشت:: ${note}]`);
  if (link) props.push(`[لینک:: ${link}]`);
  return `${label}${props.length ? ' ' + props.join(' ') : ''}`;
}

function activeShoppingItems(conn) {
  return conn.prepare(`
    SELECT i.*, s.title AS section, g.title AS grp
    FROM shopping_items i
    JOIN shopping_sections s ON s.id = i.section_id
    LEFT JOIN shopping_groups g ON g.id = i.group_id
    WHERE s.kind = 'active'
    ORDER BY s.position, i.position
  `).all();
}

function findShopItem(conn, text) {
  if (Number.isSafeInteger(text?.id)) {
    const item = activeShoppingItems(conn).find((candidate) => candidate.id === text.id);
    if (!item) throw new Error('قلم خرید پیدا نشد');
    return item;
  }
  const target = clean(text);
  let hits = activeShoppingItems(conn).filter((it) => clean(it.text) === target);
  if (hits.length === 0) hits = activeShoppingItems(conn).filter((it) => clean(splitShop(it.text).label) === target);
  if (hits.length === 0) throw new Error(`قلم پیدا نشد: ${text}`);
  if (hits.length > 1) throw new Error(`چند قلم با این نام هست: ${text}`);
  return hits[0];
}

/**
 * Guess a shopping group from a user-taught mapping first, then an inventory
 * match, then keywords. Returns null when the item is unfamiliar; the caller
 * should ask the user once rather than putting it in a random group.
 */
export function inferShoppingGroup(text) {
  const base = baseItemName(clean(text));
  if (!base) return null;
  const learned = learnings.getLearned(db(), base, 'shop');
  if (learned) return learned;
  const target = propNorm(base);
  const known = inventoryItems(db()).find((it) => propNorm(it.name) === target);
  if (known) return shopGroupForInventory(known.section);
  return classifyShopGroup(base);
}

export function inferInventorySection(text) {
  const base = baseItemName(clean(text));
  if (!base) return null;
  return learnings.getLearned(db(), base, 'inv') || inferInventorySectionKeywords(base);
}

/**
 * Add an item to a shopping section. When `teach` is set together with an
 * explicit `group` (the ask-once dialog), the choice is stored in
 * _category_map so the same question never comes back for that item.
 */
export function shoppingAdd(text, { section = SHOP_SECTION, group = null, note = '', link = '', teach = false } = {}) {
  const cleanText = clean(text);
  if (!cleanText) throw new Error('متن قلم خالی است');
  return tx((conn) => {
    const label = splitShop(cleanText).label;
    const base = baseItemName(label) || label;
    const resolvedGroup = group
      ? clean(group)
      : (learnings.getLearned(conn, base, 'shop') || inferShoppingGroup(label));
    if (!resolvedGroup) {
      const err = new Error(`دستهٔ «${base}» معلوم نشد`);
      err.code = 'NEEDS_CATEGORY';
      throw err;
    }
    const target = conn.prepare(`
      SELECT * FROM shopping_sections
      WHERE kind = 'active' AND substr(title, 1, length(?)) = ?
      ORDER BY position LIMIT 1
    `).get(section, section);
    if (!target) throw new Error(`بخش پیدا نشد: ${section}`);
    let groupId = null;
    if (resolvedGroup) {
      const g = conn.prepare('SELECT * FROM shopping_groups WHERE section_id = ? AND title = ?').get(target.id, resolvedGroup);
      if (!g) throw new Error(`گروه پیدا نشد: ${resolvedGroup}`);
      groupId = g.id;
    }
    const pos = maxPos(conn, 'SELECT max(position) AS n FROM shopping_items WHERE section_id = ? AND group_id IS ?', target.id, groupId) + 1;
    conn.prepare('INSERT INTO shopping_items(section_id, group_id, text, note, link, done, position) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(target.id, groupId, label, String(note || '').trim(), String(link || '').trim(), pos);
    if (teach && group != null) learnings.learnCategory(conn, base, 'shop', resolvedGroup);
    return resolvedGroup;
  });
}

/** Set or clear the note/link on an existing shopping item. */
export function shoppingNote(text, { note = '', link = '' } = {}) {
  return tx((conn) => {
    const item = findShopItem(conn, text);
    const label = splitShop(item.text).label;
    conn.prepare('UPDATE shopping_items SET text = ?, note = ?, link = ? WHERE id = ?')
      .run(label, String(note || '').trim(), String(link || '').trim(), item.id);
    return shopLine(label, { note, link });
  });
}

export function shoppingRemove(text) {
  tx((conn) => {
    const item = findShopItem(conn, text);
    if (item.inventory_item_id) {
      const others = conn.prepare('SELECT id FROM shopping_items WHERE inventory_item_id = ? AND id <> ?').all(item.inventory_item_id, item.id);
      if (!others.length) clearInventoryLowUnsafe(conn, item.inventory_item_id);
    }
    conn.prepare('DELETE FROM shopping_items WHERE id = ?').run(item.id);
  });
}

/** Star or unstar an item. Starred items are shown in the "ضروری" block. */
export function shoppingStar(text, starred = true) {
  return tx((conn) => {
    const item = findShopItem(conn, text);
    const on = starred === true || starred === 'true' || starred === 1 || starred === '1' ? 1 : 0;
    conn.prepare('UPDATE shopping_items SET starred = ? WHERE id = ?').run(on, item.id);
    return !!on;
  });
}

function appendPurchasedUnsafe(conn, text, { group, date, note = '', link = '' }) {
  let section = conn.prepare("SELECT * FROM shopping_sections WHERE kind = 'purchased' AND purchased_date = ? ORDER BY position DESC LIMIT 1").get(date);
  if (!section) {
    const pos = maxPos(conn, "SELECT max(position) AS n FROM shopping_sections WHERE kind = 'purchased'") + 1;
    const title = `خریده شد — ${date}`;
    const id = Number(conn.prepare("INSERT INTO shopping_sections(title, kind, purchased_date, position) VALUES (?, 'purchased', ?, ?)")
      .run(title, date, pos).lastInsertRowid);
    section = conn.prepare('SELECT * FROM shopping_sections WHERE id = ?').get(id);
  }

  let groupId = null;
  if (group) {
    const flat = String(group).replace(/^از\s+/, '').trim();
    let g = conn.prepare('SELECT * FROM shopping_groups WHERE section_id = ? AND title = ?').get(section.id, flat);
    if (!g) {
      const gpos = maxPos(conn, 'SELECT max(position) AS n FROM shopping_groups WHERE section_id = ?', section.id) + 1;
      const id = Number(conn.prepare('INSERT INTO shopping_groups(section_id, title, position) VALUES (?, ?, ?)')
        .run(section.id, flat, gpos).lastInsertRowid);
      g = conn.prepare('SELECT * FROM shopping_groups WHERE id = ?').get(id);
    }
    groupId = g.id;
  }

  const pos = maxPos(conn, 'SELECT max(position) AS n FROM shopping_items WHERE section_id = ? AND group_id IS ?', section.id, groupId) + 1;
  conn.prepare('INSERT INTO shopping_items(section_id, group_id, text, note, link, done, position) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(section.id, groupId, text, note, link, pos);
}

export function recordPurchased(text, { group = null, date = todayISO() } = {}) {
  return tx((conn) => appendPurchasedUnsafe(conn, text, { group, date }));
}

export function shoppingView({ includeIds = false } = {}) {
  const conn = db();
  const sections = conn.prepare("SELECT * FROM shopping_sections WHERE kind = 'active' ORDER BY position").all();
  const mapItem = (i, group = null) => {
    const invProps = i.inv_props ? json(i.inv_props) : {};
    return {
      ...(includeIds ? { id: i.id } : {}),
      text: i.text,
      done: !!i.done,
      label: includeIds ? splitShop(i.text).label : i.text,
      note: i.note || '',
      link: i.link || '',
      group,
      starred: !!i.starred,
      inventoryItemId: i.inventory_item_id || null,
      origin: i.origin || 'manual',
      low: !!(i.inventory_item_id && invProps[LOW_PROP]),
    };
  };
  return sections.map((s) => {
    const groups = conn.prepare('SELECT * FROM shopping_groups WHERE section_id = ? ORDER BY position').all(s.id);
    const items = conn.prepare(`
      SELECT i.*, inv.props_json AS inv_props
      FROM shopping_items i
      LEFT JOIN inventory_items inv ON inv.id = i.inventory_item_id
      WHERE i.section_id = ? AND i.group_id IS NULL
      ORDER BY i.position
    `).all(s.id);
    return {
      title: s.title,
      items: items.map((i) => mapItem(i, null)),
      groups: groups.map((g) => ({
        title: g.title,
        items: conn.prepare(`
          SELECT i.*, inv.props_json AS inv_props
          FROM shopping_items i
          LEFT JOIN inventory_items inv ON inv.id = i.inventory_item_id
          WHERE i.group_id = ?
          ORDER BY i.position
        `).all(g.id).map((i) => mapItem(i, g.title)),
      })),
    };
  });
}

function depletedBoughtUnsafe(conn, name, date) {
  const target = propNorm(name);
  if (!target) return false;
  const item = conn.prepare("SELECT * FROM depleted_items WHERE status = 'active'").all()
    .find((it) => propNorm(it.name) === target);
  if (!item) return false;
  const props = { ...json(item.props_json), 'خرید': date };
  const pos = maxPos(conn, "SELECT max(position) AS n FROM depleted_items WHERE status = 'bought'") + 1;
  conn.prepare("UPDATE depleted_items SET status = 'bought', props_json = ?, position = ? WHERE id = ?")
    .run(JSON.stringify(props), pos, item.id);
  return true;
}

export function depletedView() {
  const conn = db();
  const map = (it) => {
    const props = json(it.props_json);
    const section = props['دسته'] || '';
    return {
      name: it.name,
      props,
      section,
      essential: isEssentialItem(it.name, section),
    };
  };
  return {
    active: conn.prepare("SELECT * FROM depleted_items WHERE status = 'active' ORDER BY position").all().map(map),
    bought: conn.prepare("SELECT * FROM depleted_items WHERE status = 'bought' ORDER BY position").all().map(map),
  };
}

// ---------------------------------------------------------------- inventory

function inventoryItems(conn) {
  return conn.prepare(`
    SELECT i.*, s.title AS section
    FROM inventory_items i JOIN inventory_sections s ON s.id = i.section_id
    ORDER BY s.position, i.position
  `).all();
}

function findInventoryItem(conn, name) {
  if (Number.isSafeInteger(name?.id)) {
    const item = inventoryItems(conn).find((candidate) => candidate.id === name.id);
    if (!item) throw new Error('قلم موجودی پیدا نشد');
    return item;
  }
  const target = clean(name);
  const hits = inventoryItems(conn).filter((it) => clean(it.name) === target);
  if (hits.length === 0) throw new Error(`قلم پیدا نشد: ${name}`);
  if (hits.length > 1) throw new Error(`چند قلم با این نام هست: ${name}`);
  return hits[0];
}

/**
 * Add an item to an inventory section. With `section = null` a learned
 * mapping is tried first, then keyword rules; when neither matches a
 * NEEDS_CATEGORY error is raised for the ask-once dialog. When `teach` is
 * set together with an explicit `section`, the choice is stored in
 * _category_map so the same question never comes back for that item.
 */
export function inventoryAdd(name, { section = null, props = {}, teach = false, date = todayISO() } = {}) {
  const cleanName = clean(name);
  if (!cleanName) throw new Error('نام قلم خالی است');
  return tx((conn) => {
    const base = baseItemName(cleanName) || cleanName;
    const resolvedSection = section
      ? clean(section)
      : (learnings.getLearned(conn, base, 'inv') || inferInventorySectionKeywords(base));
    if (!resolvedSection) {
      const err = new Error(`دستهٔ «${base}» معلوم نشد`);
      err.code = 'NEEDS_CATEGORY';
      throw err;
    }
    let target = conn.prepare('SELECT * FROM inventory_sections WHERE title = ? OR substr(title, 1, length(?)) = ? ORDER BY position LIMIT 1')
      .get(resolvedSection, resolvedSection, resolvedSection);
    if (!target) {
      const pos = maxPos(conn, 'SELECT max(position) AS n FROM inventory_sections') + 1;
      const id = Number(conn.prepare('INSERT INTO inventory_sections(title, position) VALUES (?, ?)').run(resolvedSection, pos).lastInsertRowid);
      target = conn.prepare('SELECT * FROM inventory_sections WHERE id = ?').get(id);
    }
    const pos = maxPos(conn, 'SELECT max(position) AS n FROM inventory_items WHERE section_id = ?', target.id) + 1;
    const cleanProps = Object.fromEntries(Object.entries(props || {}).filter(([, v]) => v !== '' && v != null));
    conn.prepare('INSERT INTO inventory_items(section_id, name, props_json, position) VALUES (?, ?, ?, ?)')
      .run(target.id, cleanName, JSON.stringify(cleanProps), pos);
    depletedBoughtUnsafe(conn, cleanName, date);
    if (teach && section != null) learnings.learnCategory(conn, base, 'inv', resolvedSection);
    return resolvedSection;
  });
}

function clearInventoryLowUnsafe(conn, inventoryItemId) {
  const item = conn.prepare('SELECT * FROM inventory_items WHERE id = ?').get(inventoryItemId);
  if (!item) return;
  const props = { ...json(item.props_json) };
  if (!(LOW_PROP in props)) return;
  delete props[LOW_PROP];
  conn.prepare('UPDATE inventory_items SET props_json = ? WHERE id = ?').run(JSON.stringify(props), item.id);
}

export function inventoryClearLow(reference) {
  return tx((conn) => clearInventoryLowUnsafe(conn, findInventoryItem(conn, reference).id));
}

/**
 * Mark an inventory item as running low and mirror it into the active shopping
 * list. Unmarking removes the auto-created shopping row, but keeps a manually
 * added row or a starred one.
 */
export function inventoryLow(name, low = true) {
  const want = low === true || low === 'true' || low === 1 || low === '1';
  return tx((conn) => {
    const item = findInventoryItem(conn, name);
    const props = { ...json(item.props_json) };
    if (want) props[LOW_PROP] = 'بله';
    else delete props[LOW_PROP];
    conn.prepare('UPDATE inventory_items SET props_json = ? WHERE id = ?').run(JSON.stringify(props), item.id);

    if (want) {
      const section = conn.prepare("SELECT * FROM shopping_sections WHERE kind = 'active' ORDER BY position LIMIT 1").get();
      if (!section) throw new Error('بخش خرید فعال پیدا نشد');
      let linked = conn.prepare('SELECT * FROM shopping_items WHERE section_id = ? AND inventory_item_id = ? LIMIT 1').get(section.id, item.id);
      if (!linked) {
        const target = propNorm(item.name);
        const candidates = conn.prepare('SELECT * FROM shopping_items WHERE section_id = ? AND done = 0').all(section.id);
        linked = candidates.find((si) => {
          if (name?.id && si.inventory_item_id) return false;
          return propNorm(splitShop(si.text).label) === target || propNorm(baseItemName(si.text)) === target;
        }) || null;
        if (linked) {
          conn.prepare('UPDATE shopping_items SET inventory_item_id = ? WHERE id = ?').run(item.id, linked.id);
        }
      }
      if (!linked) {
        const groupTitle = shopGroupForInventory(item.section);
        let group = conn.prepare('SELECT * FROM shopping_groups WHERE section_id = ? AND title = ?').get(section.id, groupTitle);
        if (!group) {
          const gpos = maxPos(conn, 'SELECT max(position) AS n FROM shopping_groups WHERE section_id = ?', section.id) + 1;
          const id = Number(conn.prepare('INSERT INTO shopping_groups(section_id, title, position) VALUES (?, ?, ?)')
            .run(section.id, groupTitle, gpos).lastInsertRowid);
          group = conn.prepare('SELECT * FROM shopping_groups WHERE id = ?').get(id);
        }
        const pos = maxPos(conn, 'SELECT max(position) AS n FROM shopping_items WHERE section_id = ? AND group_id = ?', section.id, group.id) + 1;
        conn.prepare(`
          INSERT INTO shopping_items(section_id, group_id, text, note, link, done, starred, inventory_item_id, origin, position)
          VALUES (?, ?, ?, ?, '', 0, 0, ?, 'low', ?)
        `).run(section.id, group.id, item.name, 'از موجودی — در حال اتمام', item.id, pos);
      }
    } else {
      const linked = conn.prepare('SELECT * FROM shopping_items WHERE inventory_item_id = ?').all(item.id);
      for (const si of linked) {
        if (si.origin === 'low' && !si.starred) conn.prepare('DELETE FROM shopping_items WHERE id = ?').run(si.id);
        else conn.prepare("UPDATE shopping_items SET inventory_item_id = NULL, note = CASE WHEN note = 'از موجودی — در حال اتمام' THEN '' ELSE note END WHERE id = ?").run(si.id);
      }
    }
    return want;
  });
}

export function inventoryView({ includeIds = false } = {}) {
  const conn = db();
  return conn.prepare('SELECT * FROM inventory_sections ORDER BY position').all().map((s) => ({
    title: s.title,
    items: conn.prepare('SELECT * FROM inventory_items WHERE section_id = ? ORDER BY position').all(s.id).map((i) => {
      const props = json(i.props_json);
      return {
        ...(includeIds ? { id: i.id } : {}),
        name: i.name,
        props,
        low: !!props[LOW_PROP],
      };
    }),
  }));
}

/** Items already opened or with a use-by date, sorted by urgency. */
export function expiring(limitDays = 4, { includeIds = false } = {}) {
  const out = [];
  for (const s of inventoryView({ includeIds })) {
    for (const it of s.items) {
      const due = it.props['مصرف'] || it.props['انقضا'];
      if (!due) continue;
      const d = daysBetween(todayISO(), due);
      if (d === null) continue;
      if (d <= limitDays) out.push({
        ...(includeIds ? { id: it.id } : {}),
        name: it.name, section: s.title, due, days: d, opened: it.props['بازشده'] || null,
      });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

// ---------------------------------------------------------------- log

export function logAdd(text, date = todayISO()) {
  const cleanText = clean(text);
  if (!cleanText) throw new Error('متن خالی است');
  tx((conn) => {
    const pos = maxPos(conn, 'SELECT max(position) AS n FROM log_entries') + 1;
    conn.prepare('INSERT INTO log_entries(date, text, position) VALUES (?, ?, ?)').run(date, cleanText, pos);
  });
}

// ---------------------------------------------------------------- recipes

export function recipesList() {
  const conn = db();
  const rows = conn.prepare('SELECT * FROM recipes').all();
  const tagRows = conn.prepare('SELECT recipe_id, tag FROM recipe_tags ORDER BY recipe_id, position').all();
  const tags = new Map();
  for (const t of tagRows) {
    if (!tags.has(t.recipe_id)) tags.set(t.recipe_id, []);
    tags.get(t.recipe_id).push(t.tag);
  }
  const lines = new Map();
  for (const row of conn.prepare('SELECT recipe_id, text FROM recipe_ingredients ORDER BY recipe_id, position, id').all()) {
    if (!lines.has(row.recipe_id)) lines.set(row.recipe_id, []);
    lines.get(row.recipe_id).push(row.text);
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.title,
    summary: r.summary,
    kind: r.kind === 'collection' ? 'collection' : 'recipe',
    featured: !!r.featured,
    category: r.category,
    time: r.time_min,
    servings: r.servings,
    tags: tags.get(r.id) || [],
    ingredients: indexIngredients(r.title, lines.get(r.id)),
    image: r.image_local || r.image_source || null,
    imageSource: r.image_source || null,
    source: r.source_url || null,
    favorite: !!r.favorite,
    timeSource: r.time_source || null,
    mtime: r.updated_at,
    itemCount: r.kind === 'collection' ? String(r.body_md || '').split('\n').filter((l) => /^\s*-\s+/.test(l)).length : null,
  })).sort((a, b) => a.name.localeCompare(b.name, 'fa'));
}

export function recipeFavorite(name, favorite) {
  const id = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const on = favorite === true || favorite === 'true' || favorite === 1 ? 1 : 0;
  const res = db().prepare('UPDATE recipes SET favorite = ?, updated_at = ? WHERE id = ?').run(on, Date.now(), id);
  if (!res.changes) throw new Error('دستور پیدا نشد');
  return !!on;
}

// ---------------------------------------------------------------- category learning

/**
 * Store a user-chosen category for an item name. Shopping categories must be
 * one of the fixed groups; inventory categories must be an existing section.
 * The mapping is consulted before keyword rules on every later add.
 */
export function categoryLearn(name, kind, category) {
  const cleanName = clean(name);
  const cat = clean(category);
  if (!cleanName) throw new Error('نام قلم خالی است');
  return tx((conn) => {
    if (kind === 'shop') {
      if (!SHOP_GROUPS.includes(cat)) throw new Error(`گروه خرید نامعتبر است: ${cat}`);
    } else if (kind === 'inv') {
      const exists = INVENTORY_SECTIONS.includes(cat) || !!conn.prepare('SELECT id FROM inventory_sections WHERE title = ?').get(cat);
      if (!exists) throw new Error(`دستهٔ موجودی نامعتبر است: ${cat}`);
    } else {
      throw new Error('نوع دسته نامعتبر است');
    }
    learnings.learnCategory(conn, cleanName, kind, cat);
    return { name: cleanName, kind, category: cat };
  });
}

export { parseMoney, money };
