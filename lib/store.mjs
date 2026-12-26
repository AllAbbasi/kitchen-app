// SQLite-backed data layer for the kitchen app. The Obsidian vault is no
// longer read or written at runtime; data/kitchen.db is the source of truth.
import { getDb, tx } from './db.mjs';
import { todayISO, toFaDigits, toLatinDigits, daysBetween, parseDate, monthTitleFa } from './date.mjs';
import {
  classifyShopGroup,
  currentSection,
  inferInventorySection as inferInventorySectionKeywords,
  isEssentialItem,
  SHOP_GROUPS,
  INVENTORY_SECTIONS,
} from './categorize.mjs';
import * as learnings from './learnings.mjs';
import { indexIngredients } from '../v2/catalogue/recipe-match.mjs';

const db = () => getDb();

// ---------------------------------------------------------------- helpers

const money = (n) => toFaDigits(Number(n).toFixed(2));
const round2 = (n) => Math.round(Number(n) * 100) / 100;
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

export function shoppingToggle(text) {
  return tx((conn) => {
    const item = findShopItem(conn, text);
    const next = item.done ? 0 : 1;
    conn.prepare('UPDATE shopping_items SET done = ? WHERE id = ?').run(next, item.id);
    return !item.done;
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

/** Move an item to another fixed shopping group. */
export function shoppingMove(text, group) {
  const cleanGroup = clean(group);
  if (!cleanGroup) throw new Error('گروه خالی است');
  return tx((conn) => {
    const item = findShopItem(conn, text);
    const g = conn.prepare(`
      SELECT g.* FROM shopping_groups g
      JOIN shopping_sections s ON s.id = g.section_id
      WHERE s.kind = 'active' AND g.title = ?
      ORDER BY s.position, g.position LIMIT 1
    `).get(cleanGroup);
    if (!g) throw new Error(`گروه پیدا نشد: ${cleanGroup}`);
    conn.prepare('UPDATE shopping_items SET group_id = ? WHERE id = ?').run(g.id, item.id);
    return cleanGroup;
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

/** Tick an item and move it into the dated purchase history. */
export function shoppingPurchase(text, groupName = null, { date = todayISO(), clearLow = true } = {}) {
  tx((conn) => {
    const item = findShopItem(conn, text);
    const group = groupName || item.grp || null;
    const shown = splitShop(item.text).label;
    appendPurchasedUnsafe(conn, shown, { group, date, note: item.note || '', link: item.link || '' });
    if (clearLow && item.inventory_item_id) clearInventoryLowUnsafe(conn, item.inventory_item_id);
    conn.prepare('DELETE FROM shopping_items WHERE id = ?').run(item.id);
    depletedBoughtUnsafe(conn, baseItemName(shown), date);
  });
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

export function purchasedView({ chronological = false } = {}) {
  const conn = db();
  const sections = conn.prepare("SELECT * FROM shopping_sections WHERE kind = 'purchased' ORDER BY position").all();
  if (chronological) sections.sort((a, b) => String(a.purchased_date ?? '').localeCompare(String(b.purchased_date ?? '')));
  return sections.map((s) => ({
    title: s.title,
    items: conn.prepare('SELECT * FROM shopping_items WHERE section_id = ? AND group_id IS NULL ORDER BY position').all(s.id).map((i) => i.text),
    groups: conn.prepare('SELECT * FROM shopping_groups WHERE section_id = ? ORDER BY position').all(s.id).map((g) => ({
      title: g.title,
      items: conn.prepare('SELECT * FROM shopping_items WHERE group_id = ? ORDER BY position').all(g.id).map((i) => i.text),
    })),
  }));
}

// ---------------------------------------------------------------- depleted

export function depletedAdd(name, { qty = '', why = 'تمام شد', date = todayISO(), section = '' } = {}) {
  const cleanName = clean(name);
  if (!cleanName) throw new Error('نام قلم خالی است');
  return tx((conn) => depletedAddUnsafe(conn, cleanName, { qty, why, date, section }));
}

function depletedAddUnsafe(conn, name, { qty = '', why = 'تمام شد', date = todayISO(), section = '' } = {}) {
  const cleanName = clean(name);
  if (!cleanName) return false;
  const active = conn.prepare("SELECT * FROM depleted_items WHERE status = 'active'").all();
  if (active.some((it) => propNorm(it.name) === propNorm(cleanName))) return false;
  const props = { 'تاریخ': date, 'دلیل': why };
  if (qty) props['مقدار'] = qty;
  if (section) props['دسته'] = section;
  const pos = maxPos(conn, "SELECT max(position) AS n FROM depleted_items WHERE status = 'active'") + 1;
  conn.prepare('INSERT INTO depleted_items(name, props_json, status, position) VALUES (?, ?, ?, ?)')
    .run(cleanName, JSON.stringify(props), 'active', pos);
  return true;
}

export function depletedBought(name, date = todayISO()) {
  return tx((conn) => depletedBoughtUnsafe(conn, name, date));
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

export function depletedRemove(name) {
  return tx((conn) => {
    const target = propNorm(name);
    const item = conn.prepare('SELECT * FROM depleted_items').all()
      .find((it) => propNorm(it.name) === target);
    if (!item) return false;
    conn.prepare('DELETE FROM depleted_items WHERE id = ?').run(item.id);
    return true;
  });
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

export function inventoryRemove(name) {
  tx((conn) => {
    const item = findInventoryItem(conn, name);
    const qty = json(item.props_json)['مقدار'] || '';
    const linked = conn.prepare('SELECT * FROM shopping_items WHERE inventory_item_id = ?').all(item.id);
    for (const si of linked) {
      if (si.origin === 'low' && !si.starred) conn.prepare('DELETE FROM shopping_items WHERE id = ?').run(si.id);
      else conn.prepare("UPDATE shopping_items SET inventory_item_id = NULL, note = CASE WHEN note = 'از موجودی — در حال اتمام' THEN '' ELSE note END WHERE id = ?").run(si.id);
    }
    conn.prepare('DELETE FROM inventory_items WHERE id = ?').run(item.id);
    if (name?.id && inventoryItems(conn).some((entry) => propNorm(entry.name) === propNorm(item.name))) return;
    depletedAddUnsafe(conn, item.name, { qty, why: 'تمام شد', section: item.section });
  });
}

export function inventorySet(name, prop, value) {
  tx((conn) => {
    const item = findInventoryItem(conn, name);
    const props = { ...json(item.props_json) };
    if (value) props[prop] = value;
    else delete props[prop];
    conn.prepare('UPDATE inventory_items SET props_json = ? WHERE id = ?').run(JSON.stringify(props), item.id);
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

// ---------------------------------------------------------------- expenses

export function computeTotals(rows) {
  const byCategory = {};
  const byStore = {};
  let total = 0;
  for (const r of rows) {
    byCategory[r.category] = (byCategory[r.category] || 0) + r.amount;
    byStore[r.store] = (byStore[r.store] || 0) + r.amount;
    total += r.amount;
  }
  return {
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, round2(v)])),
    byStore: Object.fromEntries(Object.entries(byStore).map(([k, v]) => [k, round2(v)])),
    total: round2(total),
  };
}

function monthBundle(conn, m) {
  const rows = conn.prepare('SELECT date, store, category, item, amount FROM expense_rows WHERE month_id = ? ORDER BY position').all(m.id);
  const refunds = conn.prepare('SELECT item, amount FROM expense_refunds WHERE month_id = ? ORDER BY position').all(m.id);
  const debts = conn.prepare('SELECT item, amount, paid, paid_date FROM expense_debts WHERE month_id = ? ORDER BY position').all(m.id)
    .map((r) => ({ item: r.item, amount: r.amount, paid: !!r.paid, paidDate: r.paid_date || null }));
  const unpaidDebts = debts.filter((d) => !d.paid);
  const paidDebts = debts.filter((d) => d.paid);
  const storedRow = conn.prepare('SELECT * FROM expense_stored WHERE month_id = ?').get(m.id);
  const stored = storedRow ? { byCategory: json(storedRow.by_category_json), total: storedRow.total } : null;
  const computed = computeTotals(rows);
  const refundsTotal = refunds.reduce((n, r) => n + r.amount, 0);
  const debtsTotal = unpaidDebts.reduce((n, r) => n + r.amount, 0);
  const paidDebtsTotal = paidDebts.reduce((n, r) => n + r.amount, 0);
  return {
    title: m.title,
    startDate: m.start_date || null,
    rows,
    computed,
    stored,
    refunds,
    refundsTotal: round2(refundsTotal),
    debts: unpaidDebts,
    debtsTotal: round2(debtsTotal),
    paidDebts,
    paidDebtsTotal: round2(paidDebtsTotal),
    net: round2(computed.total - refundsTotal),
  };
}

export function expensesView(index = null) {
  const conn = db();
  const months = conn.prepare("SELECT * FROM expense_months ORDER BY COALESCE(start_date, '9999-12-31') ASC, position").all().map((m) => monthBundle(conn, m));
  if (!months.length) return null;
  let sel;
  if (index == null) {
    const prefix = todayISO().slice(0, 7);
    const current = months.findIndex((m) => m.startDate && m.startDate.startsWith(prefix));
    sel = current >= 0 ? current : months.length - 1;
  } else {
    sel = Math.max(0, Math.min(index, months.length - 1));
  }
  return { ...months[sel], months, selected: sel };
}

/** Totals currently recorded, so mismatches can be surfaced instead of overwritten. */
export function storedTotals() {
  const conn = db();
  const m = conn.prepare('SELECT * FROM expense_months ORDER BY position LIMIT 1').get();
  if (!m) return null;
  const row = conn.prepare('SELECT * FROM expense_stored WHERE month_id = ?').get(m.id);
  return row ? { byCategory: json(row.by_category_json), total: row.total } : null;
}

/** Month title ("اکتبر ۲۰۲۶") for a given date string. */
export function monthTitleFor(date) {
  const d = parseDate(date);
  if (d === null) return null;
  return monthTitleFa(d);
}

function ensureMonth(conn, title, startDate = null) {
  let m = conn.prepare('SELECT * FROM expense_months WHERE title = ?').get(title);
  if (m) {
    if (startDate && (!m.start_date || startDate < m.start_date)) {
      conn.prepare('UPDATE expense_months SET start_date = ? WHERE id = ?').run(startDate, m.id);
    }
    return conn.prepare('SELECT * FROM expense_months WHERE id = ?').get(m.id);
  }
  const pos = maxPos(conn, 'SELECT max(position) AS n FROM expense_months') + 1;
  const id = Number(conn.prepare('INSERT INTO expense_months(title, start_date, position) VALUES (?, ?, ?)').run(title, startDate, pos).lastInsertRowid);
  m = conn.prepare('SELECT * FROM expense_months WHERE id = ?').get(id);
  conn.prepare('INSERT INTO expense_stored(month_id, by_category_json, total) VALUES (?, ?, ?)').run(m.id, '{}', 0);
  return m;
}

export function expenseAdd({ date, store, category, item, amount }) {
  tx((conn) => {
    const first = conn.prepare('SELECT title FROM expense_months ORDER BY position LIMIT 1').get();
    const title = monthTitleFor(date) || first?.title || '';
    if (!title) throw new Error('ماه پیدا نشد');
    const month = ensureMonth(conn, title, date);
    const pos = maxPos(conn, 'SELECT max(position) AS n FROM expense_rows WHERE month_id = ?', month.id) + 1;
    conn.prepare('INSERT INTO expense_rows(month_id, date, store, category, item, amount, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(month.id, date, store, category, item, Number(amount), pos);
    recomputeMonthUnsafe(conn, title);
  });
}

function recomputeMonthUnsafe(conn, title) {
  const m = conn.prepare('SELECT * FROM expense_months WHERE title = ?').get(title);
  if (!m) return;
  const rows = conn.prepare('SELECT category, store, amount FROM expense_rows WHERE month_id = ? ORDER BY position').all(m.id);
  const { byCategory, total } = computeTotals(rows);
  conn.prepare('INSERT INTO expense_stored(month_id, by_category_json, total) VALUES (?, ?, ?) ON CONFLICT(month_id) DO UPDATE SET by_category_json = excluded.by_category_json, total = excluded.total')
    .run(m.id, JSON.stringify(byCategory), total);
}

export function recomputeMonth(title) {
  tx((conn) => recomputeMonthUnsafe(conn, title));
}

export function recomputeTotals() {
  tx((conn) => {
    for (const m of conn.prepare('SELECT title FROM expense_months ORDER BY position').all()) recomputeMonthUnsafe(conn, m.title);
  });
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

export function parseLog() {
  const entries = db().prepare('SELECT * FROM log_entries ORDER BY position').all()
    .map((e) => ({ date: e.date, text: e.text, line: e.position }));
  return { entries };
}

export function logView() {
  return db().prepare('SELECT * FROM log_entries ORDER BY position DESC').all()
    .map((e) => ({ date: e.date, text: e.text, line: e.position }));
}

// ---------------------------------------------------------------- kitchen dashboard

export function kitchenView() {
  const sections = db().prepare('SELECT * FROM kitchen_sections ORDER BY position').all()
    .map((s) => ({ title: s.title, lines: String(s.body_md || '').split('\n') }));
  const cleanLine = (l) => l.replace(/^>\s?\[![^\]]+\]\s*/, '').replace(/^>\s?/, '').replace(/^- \[[ x]\]\s*/, '').replace(/^-\s*/, '').trim();
  const lines = (arr) => arr.map(cleanLine).filter(Boolean);
  const today = sections.find((s) => s.title.startsWith('امروز'));
  const soon = sections.find((s) => s.title.startsWith('زودمصرف'));
  const week = sections.find((s) => s.title.startsWith('برنامه این هفته'));
  const freezer = sections.find((s) => s.title.startsWith('فریزر'));
  return {
    today: today ? { title: today.title.replace('امروز — ', ''), lines: lines(today.lines) } : null,
    soon: soon ? lines(soon.lines) : [],
    week: week ? week.lines.filter((l) => l.startsWith('- ')).map((l) => ({
      done: /^- \[x\]/.test(l),
      text: l.replace(/^- \[[ x]\]\s*/, '').trim(),
    })) : [],
    freezer: freezer ? lines(freezer.lines) : [],
  };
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

export function recipeText(name) {
  const id = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!id || id.split('/').some((p) => p === '..' || p === '.')) throw new Error('نام دستور نامعتبر است');
  const row = db().prepare('SELECT body_md FROM recipes WHERE id = ?').get(id);
  if (!row) throw new Error('دستور پیدا نشد');
  return row.body_md;
}

export function localImageFor(url) {
  if (!url) return null;
  if (String(url).startsWith('/recipe-images/')) return url;
  const conn = db();
  const row = conn.prepare('SELECT image_local FROM recipes WHERE image_source = ? AND image_local IS NOT NULL LIMIT 1').get(url)
    || conn.prepare('SELECT image_local FROM recipes WHERE image_source = ? AND image_local IS NOT NULL LIMIT 1').get(decodeURI(String(url)));
  return row?.image_local || null;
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

/** Remove a learned mapping; returns true when one existed. */
export function categoryForget(name, kind) {
  if (kind !== 'shop' && kind !== 'inv') throw new Error('نوع دسته نامعتبر است');
  return tx((conn) => learnings.forgetCategory(conn, clean(name), kind));
}

/** The learned category map, optionally filtered by kind. */
export function categoryList(kind = null) {
  if (kind && kind !== 'shop' && kind !== 'inv') throw new Error('نوع دسته نامعتبر است');
  return learnings.allLearned(db(), kind);
}

// ---------------------------------------------------------------- compact summary for the agent

export function summaryText() {
  const shop = shoppingView();
  const pending = shop.flatMap((s) => [...s.items, ...s.groups.flatMap((g) => g.items)]).filter((i) => !i.done);
  const exp = expiring(7);
  const expData = expensesView();
  const k = kitchenView();
  const today = todayISO();
  const out = [];
  out.push(`امروز: ${today}`);
  if (k.today) out.push(`برنامه: ${k.today.title} — ${k.today.lines.slice(0, 2).join(' / ')}`);
  out.push(`خرید باقی‌مانده (${pending.length}): ${pending.map((p) => `${p.starred ? '★ ' : ''}${p.low ? '! ' : ''}${p.text}`).join(' · ') || 'خالی'}`);
  out.push(`زودمصرف: ${exp.map((e) => `${e.name}${e.days < 0 ? ' (گذشته)' : e.days === 0 ? ' (امروز)' : ` (${toFaDigits(e.days)} روز)`}`).join(' · ') || 'ندارد'}`);
  if (expData) {
    const storedTotal = expData.stored?.total ?? null;
    const computed = expData.computed.total;
    const mismatch = storedTotal !== null && Math.abs(storedTotal - computed) > 0.005;
    out.push(`خرج ماه: ${money(computed)}${mismatch ? ` (ثبت‌شده ${money(storedTotal)} — اختلاف)` : ''} · ${Object.entries(expData.computed.byCategory).map(([k2, v]) => `${k2} ${money(v)}`).join(' · ')}`);
  }
  const inv = inventoryView();
  out.push(`موجودی: ${inv.reduce((n, s) => n + s.items.length, 0)} قلم در ${inv.length} دسته`);
  return out.join('\n');
}

export function readText() {
  throw new Error('فایل‌های مارک‌داون دیگر منبع داده نیستند');
}

export { parseMoney, money };
