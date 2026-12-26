import { getDb, tx } from '../../lib/db.mjs';
import { allLearned, learnCategory } from '../../lib/learnings.mjs';
import * as store from '../../lib/store.mjs';
import { currentSection, SHOP_GROUPS, sectionRank } from '../../lib/categorize.mjs';
import { todayISO } from '../../lib/date.mjs';
import {
  DETAILS_PROP, PRICE_PROP, PURCHASED_PROP, confirmedPurchaseEvidence, identifyProduct, mergeDetails,
  normalizeInventoryFromReceipts, normalizeStock,
  productDetails, productKey, productPriceCents, productPurchasedOn,
} from '../catalogue/items.mjs';
import { receiptHistoryGroup } from '../purchases/model.mjs';
import { ApiError, badInput, text } from './validation.mjs';

const ids = { includeIds: true };
const ready = new WeakSet();
const marker = 'v2_canonical_product_catalogue';
const sectionMarker = 'v2_sections';
const byShelf = (a, b) => sectionRank(a.title) - sectionRank(b.title);

function withStockDetails(item) {
  return {
    ...item,
    details: productDetails(item.props),
    priceCents: productPriceCents(item.props),
    purchasedOn: productPurchasedOn(item.props),
  };
}

function cartData(db) {
  return new Map(db.prepare(`
    SELECT i.id, i.v2_details, i.v2_price_cents, i.v2_requested_on FROM shopping_items AS i
    JOIN shopping_sections AS s ON s.id = i.section_id WHERE s.kind = 'active'
  `).all()
    .map(row => [row.id, { details: row.v2_details, priceCents: row.v2_price_cents, requestedOn: row.v2_requested_on }]));
}

function pendingRows(db) {
  return db.prepare(`
    SELECT i.*, g.title AS group_name FROM shopping_items AS i
    JOIN shopping_sections AS s ON s.id = i.section_id
    LEFT JOIN shopping_groups AS g ON g.id = i.group_id
    WHERE s.kind = 'active' AND i.done = 0 ORDER BY s.position, i.position, i.id
  `).all();
}

function cartItem(row) {
  return {
    id: row.id, label: row.text, text: row.text, done: Boolean(row.done),
    group: row.group_name, details: row.v2_details, priceCents: row.v2_price_cents,
    note: row.note, link: row.link, inventoryItemId: row.inventory_item_id, origin: row.origin,
  };
}

function parseProps(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function recentExpenses(db, today) {
  const expenses = db.prepare(`
    SELECT date, store, item, CAST(round(amount * 100) AS INTEGER) AS amountCents
    FROM expense_rows WHERE date BETWEEN date(?, '-30 days') AND ? ORDER BY date, id
  `).all(today, today);
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'v2_expenses'").get()) {
    expenses.push(...db.prepare(`
      SELECT date, store, item, amount_cents AS amountCents FROM v2_expenses
      WHERE date BETWEEN date(?, '-30 days') AND ? ORDER BY date, id
    `).all(today, today));
  }
  return expenses;
}

function reconcileLegacyShopping(db, expenses, today) {
  const evidence = confirmedPurchaseEvidence(expenses, today, store.depletedView());
  const inventory = inventoryRecords();
  const history = purchasedProducts(db);
  const recorded = new Set(history.flatMap(({ items, groups }) => [...items, ...groups.flatMap((group) => group.items)])
    .map(({ date, name }) => `${date}/${productKey(name)}`));
  const stocked = [];
  const confirmed = new Map();
  for (const row of pendingRows(db).map(cartItem)) {
    const key = productKey(row.label);
    const lots = inventory.filter((stock) => productKey(stock.name) === key);
    if (isIntentionalLow(row, lots)) continue;
    const receipt = evidence.get(key);
    if (receipt) {
      const group = confirmed.get(key) || { receipt, carts: [] };
      group.carts.push(row);
      confirmed.set(key, group);
    } else if (lots.length) stocked.push(row);
  }
  removePending(db, stocked, 'already_stocked');
  for (const [key, { receipt, carts }] of confirmed) {
    const { date, name } = receipt;
    if (recorded.has(`${date}/${key}`)) {
      removePending(db, carts, 'receipt_evidence');
    } else {
      recordProductPurchase(db, receipt, {
        date, group: carts.find((cart) => cart.group)?.group || receiptHistoryGroup(name), carts,
        reason: 'receipt_evidence',
      });
    }
  }
}

function migrateCatalogue(conn, columns) {
  if (!columns.some(({ name }) => name === 'v2_details')) {
    conn.exec("ALTER TABLE shopping_items ADD COLUMN v2_details TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.some(({ name }) => name === 'v2_price_cents')) {
    conn.exec('ALTER TABLE shopping_items ADD COLUMN v2_price_cents INTEGER');
  }
  conn.exec(`CREATE TABLE IF NOT EXISTS v2_shopping_reconciliation (
    shopping_item_id INTEGER PRIMARY KEY,
    reason TEXT NOT NULL,
    snapshot_json TEXT NOT NULL
  )`);
  const today = todayISO();
  const receipts = recentExpenses(conn, today);
  const inventory = conn.prepare('SELECT id, name, props_json FROM inventory_items').all()
    .map(({ id, name, props_json }) => ({ id, name, props: parseProps(props_json) }));
  const updateInventory = conn.prepare('UPDATE inventory_items SET name = ?, props_json = ? WHERE id = ?');
  for (const { id, name, props } of normalizeInventoryFromReceipts(inventory, receipts)) {
    updateInventory.run(name, JSON.stringify(props), id);
  }
  const updateDepleted = conn.prepare('UPDATE depleted_items SET name = ?, props_json = ? WHERE id = ?');
  for (const { id, name, props_json } of conn.prepare('SELECT id, name, props_json FROM depleted_items').all()) {
    const normalized = normalizeStock(name, parseProps(props_json));
    updateDepleted.run(normalized.name, JSON.stringify(normalized.props), id);
  }
  const updateCart = conn.prepare('UPDATE shopping_items SET text = ?, v2_details = ?, note = ?, link = ? WHERE id = ?');
  for (const row of conn.prepare('SELECT id, text, v2_details, note, link FROM shopping_items').all()) {
    const fields = {};
    const raw = row.text.replace(/\[(یادداشت|لینک)::\s*([^\]]*)\]/g, (_, key, value) => {
      fields[key] = value.trim();
      return '';
    });
    const item = identifyProduct(raw);
    updateCart.run(item.name, mergeDetails(item.details, row.v2_details), row.note || fields.یادداشت || '',
      row.link || fields.لینک || '', row.id);
  }
  reconcileLegacyShopping(conn, receipts, today);
  conn.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(marker);
}

function shelfId(db, table, title, sectionId) {
  const scoped = sectionId === undefined ? '' : ' AND section_id = ?';
  const scope = sectionId === undefined ? [] : [sectionId];
  const found = db.prepare(`SELECT id FROM ${table} WHERE title = ?${scoped}`).get(title, ...scope);
  if (found) return found.id;
  const columns = sectionId === undefined ? 'title, position' : 'title, position, section_id';
  return Number(db.prepare(`INSERT INTO ${table}(${columns}) VALUES (?, ?${sectionId === undefined ? '' : ', ?'})`)
    .run(title, sectionRank(title), ...scope).lastInsertRowid);
}

// Move stored rows to the reorganised shelves. The shopping list uses the same ones.
function migrateSections(db) {
  const stock = db.prepare(`SELECT i.id, i.name, s.title FROM inventory_items AS i
    JOIN inventory_sections AS s ON s.id = i.section_id`).all();
  for (const { id, name, title } of stock) {
    const next = currentSection(title, name);
    if (next !== title) db.prepare('UPDATE inventory_items SET section_id = ? WHERE id = ?').run(shelfId(db, 'inventory_sections', next), id);
  }
  const requests = db.prepare(`SELECT i.id, i.text, i.section_id AS sectionId, g.title FROM shopping_items AS i
    JOIN shopping_groups AS g ON g.id = i.group_id`).all();
  for (const { id, text: name, sectionId, title } of requests) {
    const next = currentSection(title, name);
    if (next !== title) db.prepare('UPDATE shopping_items SET group_id = ? WHERE id = ?').run(shelfId(db, 'shopping_groups', next, sectionId), id);
  }
  for (const [table, column] of [['inventory_items', 'section_id'], ['shopping_items', 'group_id']]) {
    const shelves = table === 'inventory_items' ? 'inventory_sections' : 'shopping_groups';
    for (const { id, title } of db.prepare(`SELECT id, title FROM ${shelves}
      WHERE id NOT IN (SELECT ${column} FROM ${table} WHERE ${column} IS NOT NULL)`).all()) {
      if (currentSection(title) !== title) db.prepare(`DELETE FROM ${shelves} WHERE id = ?`).run(id);
    }
  }
  const depleted = db.prepare('SELECT id, name, props_json FROM depleted_items').all()
    .map(row => ({ ...row, props: parseProps(row.props_json) }));
  for (const { id, name, props } of depleted) {
    if (!props.دسته) continue;
    db.prepare('UPDATE depleted_items SET props_json = ? WHERE id = ?')
      .run(JSON.stringify({ ...props, دسته: currentSection(props.دسته, name) }), id);
  }
  for (const { name, kind, category } of allLearned(db)) {
    const next = currentSection(category, name);
    if (next !== category) learnCategory(db, name, kind, next);
  }
  // Requests used to copy the brand and size of the finished pack.
  const packs = [...db.prepare('SELECT name, props_json FROM inventory_items').all(), ...depleted];
  for (const row of pendingRows(db)) {
    const copied = packs.some(pack => productKey(pack.name) === productKey(row.text) &&
      parseProps(pack.props_json)[DETAILS_PROP] === row.v2_details);
    if (copied || row.origin === 'low') db.prepare("UPDATE shopping_items SET v2_details = '' WHERE id = ?").run(row.id);
  }
}

export function ensureCatalogue() {
  const db = getDb();
  if (ready.has(db)) return db;
  tx((conn) => {
    const columns = conn.prepare('PRAGMA table_info(shopping_items)').all();
    if (!columns.some(({ name }) => name === 'v2_requested_on')) {
      conn.exec('ALTER TABLE shopping_items ADD COLUMN v2_requested_on TEXT');
    }
    const migrated = conn.prepare('SELECT 1 FROM meta WHERE key = ?');
    if (!migrated.get(marker)) migrateCatalogue(conn, columns);
    if (!migrated.get(sectionMarker)) {
      migrateSections(conn);
      conn.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(sectionMarker);
    }
    ensureShoppingList(conn);
  });
  ready.add(db);
  return db;
}
export function inventoryProducts() {
  return store.inventoryView(ids).map(({ title, items }) => ({ title, items: items.map(withStockDetails) })).sort(byShelf);
}

export function inventoryRecords() {
  return inventoryProducts().flatMap(({ title, items }) => items.map((item) => ({ ...item, section: title })));
}

export function inventoryProduct(reference) {
  const matches = inventoryRecords().filter((entry) => typeof reference === 'string'
    ? productKey(entry.name) === productKey(reference)
    : entry.id === reference.id);
  if (!matches.length) throw new ApiError(404, 'قلم موجودی پیدا نشد.');
  if (matches.length > 1) throw new ApiError(409, 'چند قلم موجودی این نام را دارند. یک قلم مشخص را انتخاب کنید.');
  return matches[0];
}

export function shoppingProducts(db) {
  const metadata = cartData(db);
  const attach = (items) => items.map((item) => ({ ...item, ...metadata.get(item.id) }));
  return store.shoppingView(ids).map(({ title, items, groups }) => ({
    title, items: attach(items), groups: groups.map((group) => ({ ...group, items: attach(group.items) })).sort(byShelf),
  }));
}

export function shoppingRecords(db) {
  return shoppingProducts(db).flatMap(({ items, groups }) => [...items, ...groups.flatMap((group) => group.items)]);
}

export function shoppingProduct(db, reference) {
  const matches = shoppingRecords(db).filter((entry) => typeof reference === 'string'
    ? productKey(entry.label) === productKey(reference)
    : entry.id === reference.id);
  if (!matches.length) throw new ApiError(404, 'قلم خرید پیدا نشد.');
  if (matches.length > 1) throw new ApiError(409, 'چند قلم خرید این نام را دارند. یک قلم مشخص را انتخاب کنید.');
  return matches[0];
}

export function purchasedProducts(db) {
  const rows = db.prepare(`
    SELECT text AS name, v2_details AS details, v2_price_cents AS priceCents
    FROM shopping_items WHERE section_id = ? AND group_id IS ? ORDER BY position, id
  `);
  const groups = db.prepare('SELECT id, title FROM shopping_groups WHERE section_id = ? ORDER BY position, id');
  const dates = db.prepare(`
    SELECT id, title, purchased_date AS date FROM shopping_sections
    WHERE kind = 'purchased' ORDER BY coalesce(purchased_date, ''), position, id
  `).all();
  return dates.map(({ id, title, date }) => {
    const items = (group) => rows.all(id, group).map((row) => date ? { ...row, date } : row);
    return { title, items: items(null), groups: groups.all(id).map((group) => ({ title: group.title, items: items(group.id) })) };
  });
}

export function matchingPending(db, name) {
  const key = productKey(name);
  return pendingRows(db).filter((row) => productKey(row.text) === key).map(cartItem);
}

export function isIntentionalLow(row, lots) {
  return row.origin === 'low' || Boolean(row.inventoryItemId) || lots.some((lot) => lot.low);
}

export function removePending(db, rows, reason, { clearLow = false } = {}) {
  const loaded = db.prepare('SELECT * FROM shopping_items WHERE id = ?');
  const insertAudit = db.prepare(`
    INSERT OR REPLACE INTO v2_shopping_reconciliation (shopping_item_id, reason, snapshot_json)
    VALUES (?, ?, ?)
  `);
  const deleteRow = db.prepare('DELETE FROM shopping_items WHERE id = ?');
  for (const row of rows) {
    const source = loaded.get(row.id);
    if (!source) continue;
    insertAudit.run(row.id, reason, JSON.stringify(source));
    deleteRow.run(row.id);
  }
  if (clearLow) {
    const inventoryIds = new Set(inventoryRecords().map(({ id }) => id));
    for (const id of new Set(rows.map(({ inventoryItemId }) => inventoryItemId))) {
      if (inventoryIds.has(id)) store.inventoryClearLow({ id });
    }
  }
}

export function updateShoppingMetadata(db, id, details, priceCents) {
  db.prepare('UPDATE shopping_items SET v2_details = ?, v2_price_cents = ? WHERE id = ?').run(details, priceCents, id);
}

export function lastInsertedShoppingId(db) {
  // Category learning can insert a row after the legacy store adds the cart entry.
  return db.prepare('SELECT max(id) AS id FROM shopping_items').get().id;
}

export function recordProductPurchase(db, item, { date, group, carts, reason = 'purchase_recorded' }) {
  const linked = carts[0];
  store.recordPurchased(item.name, { group, date });
  const id = lastInsertedShoppingId(db);
  updateShoppingMetadata(db, id, item.details, item.priceCents);
  if (linked?.note || linked?.link) {
    db.prepare('UPDATE shopping_items SET note = ?, link = ? WHERE id = ?').run(linked.note, linked.link, id);
  }
  removePending(db, carts, reason, { clearLow: true });
  if (reason === 'purchase_recorded') markReplenished(db, item.name, date);
}

export function markReplenished(db, name, date) {
  const key = productKey(name);
  const rows = db.prepare("SELECT id, name, props_json FROM depleted_items WHERE status = 'active'").all()
    .filter((row) => productKey(row.name) === key);
  if (!rows.length) return;
  const position = db.prepare("SELECT coalesce(max(position), -1) AS last FROM depleted_items WHERE status = 'bought'").get().last;
  const update = db.prepare("UPDATE depleted_items SET status = 'bought', props_json = ?, position = ? WHERE id = ?");
  for (const [index, row] of rows.entries()) {
    const properties = date ? JSON.stringify({ ...parseProps(row.props_json), [PURCHASED_PROP]: date }) : row.props_json;
    update.run(properties, position + index + 1, row.id);
  }
}

export function clearProductLow(name) {
  const key = productKey(name);
  for (const item of inventoryRecords()) {
    if (item.low && productKey(item.name) === key) store.inventoryClearLow({ id: item.id });
  }
}

export function updateStockProduct(db, current, name, properties) {
  const combined = { ...current.props };
  for (const [key, value] of Object.entries(properties)) {
    if (value === '' || value == null) delete combined[key];
    else combined[key] = value;
  }
  if (properties[PRICE_PROP] === null) delete combined.قیمت;
  const normalized = normalizeStock(name, combined);
  db.prepare('UPDATE inventory_items SET name = ?, props_json = ? WHERE id = ?')
    .run(normalized.name, JSON.stringify(normalized.props), current.id);
  if (productKey(normalized.name) !== productKey(current.name)) {
    db.prepare("UPDATE shopping_items SET text = ? WHERE inventory_item_id = ? AND origin = 'low'")
      .run(normalized.name, current.id);
    db.prepare("UPDATE shopping_items SET inventory_item_id = NULL WHERE inventory_item_id = ? AND origin <> 'low'")
      .run(current.id);
  }
  return normalized.name;
}

export function priceInput(value) {
  if (value == null) return value;
  if (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000) {
    throw badInput('مبلغ باید به سانتیم و در محدودهٔ مجاز باشد.');
  }
  return value;
}

export function explicitProductFields(body) {
  const fields = {};
  if (body.details !== undefined) fields[DETAILS_PROP] = text(body.details, 'جزئیات', { optional: true, limit: 1200 });
  if (body.priceCents !== undefined) fields[PRICE_PROP] = priceInput(body.priceCents);
  return fields;
}

function otherLots(stock) {
  const key = productKey(stock.name);
  return inventoryRecords().filter(item => item.id !== stock.id && productKey(item.name) === key);
}

export function moveRequest(db, id, group) {
  const { section_id: list } = db.prepare('SELECT section_id FROM shopping_items WHERE id = ?').get(id);
  db.prepare('UPDATE shopping_items SET group_id = ? WHERE id = ?').run(shelfId(db, 'shopping_groups', group, list), id);
}

// Every pack of a product shares one shelf, on the shopping list too.
export function moveProduct(db, name, section) {
  const shelf = shelfId(db, 'inventory_sections', section);
  for (const { id } of productPacks(db, { name })) {
    db.prepare('UPDATE inventory_items SET section_id = ? WHERE id = ?').run(shelf, id);
  }
  for (const { id } of matchingPending(db, name)) moveRequest(db, id, section);
  store.categoryLearn(name, 'inv', section);
  store.categoryLearn(name, 'shop', section);
}

export function productPacks(db, { name }) {
  const key = productKey(name);
  const linked = new Set(matchingPending(db, name).map(row => row.inventoryItemId));
  // Finish a linked low pack last so its request, priority and notes survive.
  return inventoryRecords().filter(item => productKey(item.name) === key)
    .sort((a, b) => Number(linked.has(a.id)) - Number(linked.has(b.id)));
}

// A new kitchen has no shopping list, or shelves on it, yet.
function ensureShoppingList(db) {
  const created = db.prepare(`INSERT INTO shopping_sections(title, position)
    SELECT 'لیست خرید', 0 WHERE NOT EXISTS (SELECT 1 FROM shopping_sections WHERE kind = 'active')`).run();
  if (!created.changes) return;
  for (const title of SHOP_GROUPS) shelfId(db, 'shopping_groups', title, Number(created.lastInsertRowid));
}

// The shopping request is for a product, even if several packs are marked low.
export function setProductLow(db, stock, low, today) {
  if (low) ensureShoppingList(db);
  const pending = matchingPending(db, stock.name);
  const linked = pending.find(row => row.inventoryItemId === stock.id);
  if (low && !linked && pending.length) {
    db.prepare('UPDATE shopping_items SET inventory_item_id = ? WHERE id = ?').run(stock.id, pending[0].id);
  } else if (!low && linked) {
    const next = otherLots(stock).find(item => item.low);
    if (next && !pending.some(row => row.inventoryItemId === next.id)) {
      db.prepare('UPDATE shopping_items SET inventory_item_id = ? WHERE id = ?').run(next.id, linked.id);
    }
  }
  store.inventoryLow({ id: stock.id }, low);
  if (low) {
    db.prepare('UPDATE shopping_items SET v2_requested_on = ? WHERE inventory_item_id = ? AND done = 0')
      .run(today, stock.id);
  } else if (linked?.origin === 'low' && linked.starred) {
    db.prepare("UPDATE shopping_items SET origin = 'manual' WHERE id = ? AND inventory_item_id IS NULL").run(linked.id);
  }
  return low;
}

export function finishStock(db, stock, addToShopping, today) {
  if (otherLots(stock).length) {
    setProductLow(db, stock, false, today);
    db.prepare('DELETE FROM inventory_items WHERE id = ?').run(stock.id);
    return;
  }
  if (addToShopping && !matchingPending(db, stock.name).length) {
    // Reuse the placement rules for a low-stock request before detaching it.
    setProductLow(db, stock, true, today);
  }
  const detach = db.prepare(`UPDATE shopping_items SET inventory_item_id = NULL, origin = 'manual',
    note = CASE WHEN note = 'از موجودی — در حال اتمام' THEN '' ELSE note END
    WHERE id = ?`);
  for (const row of matchingPending(db, stock.name)) {
    if (row.origin === 'low' || row.inventoryItemId === stock.id) detach.run(row.id);
  }
  db.prepare('DELETE FROM inventory_items WHERE id = ?').run(stock.id);

  // Stock proves a stale depletion ended, but does not tell us the restock date.
  markReplenished(db, stock.name);
  const properties = { تاریخ: today, دلیل: 'تمام شد', دسته: stock.section };
  if (stock.props.مقدار) properties.مقدار = stock.props.مقدار;
  if (stock.props[DETAILS_PROP]) properties[DETAILS_PROP] = stock.props[DETAILS_PROP];
  db.prepare(`INSERT INTO depleted_items(name, props_json, status, position)
    SELECT ?, ?, 'active', coalesce(max(position), -1) + 1 FROM depleted_items WHERE status = 'active'`)
    .run(stock.name, JSON.stringify(properties));
}
