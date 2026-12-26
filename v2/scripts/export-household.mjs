import { linkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { formatGregorian, parseDate } from '../../lib/date.mjs';

const maxBytes = 250 * 1024;
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

class ExportError extends Error {}

function requireCondition(value, message) {
  if (!value) throw new ExportError(message);
}

function positiveId(value) {
  requireCondition(Number.isSafeInteger(value) && value > 0, 'A source row has an invalid identifier.');
  return value;
}

function text(value, limit, { required = false } = {}) {
  const result = value == null && !required ? '' : value;
  requireCondition(typeof result === 'string' && result.length <= limit && (!required || result.trim()),
    'A source row has invalid text or exceeds the migration field limit.');
  return result;
}

function recordProperties(value) {
  let properties;
  try {
    properties = JSON.parse(value);
  } catch {
    throw new ExportError('A source row contains invalid property JSON.');
  }
  requireCondition(properties !== null && typeof properties === 'object' && !Array.isArray(properties),
    'A source row contains properties outside the migration format.');
  for (const [key, item] of Object.entries(properties)) {
    requireCondition(key && !unsafeKeys.has(key) &&
      (item === null || typeof item === 'string' || typeof item === 'boolean' || Number.isFinite(item)),
    'A source row contains a property outside the migration format.');
  }
  return properties;
}

function effectiveDate(value) {
  const raw = text(value, 200, { required: true });
  const days = parseDate(raw);
  requireCondition(days !== null, 'A source expense or purchase is missing a supported date.');
  const date = formatGregorian(days);
  requireCondition(/^(?:17|18|19|20|21)\d{2}-\d{2}-\d{2}$/.test(date),
    'A source expense or purchase has a date outside the supported range.');
  if (/^(?:17|18|19|20|21)\d{2}-\d{2}-\d{2}$/.test(raw)) {
    requireCondition(date === raw, 'A source expense or purchase has an invalid calendar date.');
  }
  return date;
}

function shoppingFields(value) {
  const embedded = {};
  const label = value.replace(/\[(یادداشت|لینک)::\s*([^\]]*)\]/g, (_, key, item) => {
    embedded[key] = item.trim();
    return '';
  }).replace(/\s*[—–-]\s*$/, '').replace(/\s+/g, ' ').trim();
  return { label: text(label, 200, { required: true }), embedded };
}

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name));
}

function learnedCategories(db) {
  const learned = { inv: Object.create(null), shop: Object.create(null) };
  if (!hasTable(db, '_category_map')) return learned;
  const rows = db.prepare('SELECT kind, name, category FROM _category_map ORDER BY kind, name').all();
  for (const row of rows) {
    requireCondition(Object.hasOwn(learned, row.kind) && !unsafeKeys.has(row.name),
      'The source has an unsupported learned category.');
    learned[row.kind][text(row.name, 200, { required: true })] = text(row.category, 200, { required: true });
  }
  return learned;
}

function exportState(db) {
  db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 5000; BEGIN');
  for (const table of ['inventory_items', 'shopping_groups', 'shopping_items', 'expense_rows']) {
    requireCondition(!db.prepare(`PRAGMA foreign_key_check(${table})`).get(),
      'A source household table contains a broken reference.');
  }
  const inventory = db.prepare(`
    SELECT i.id, i.name, i.props_json, s.title AS section
    FROM inventory_items i JOIN inventory_sections s ON i.section_id = s.id
    ORDER BY s.position, s.id, i.position, i.id
  `).all().map(row => ({
    id: positiveId(row.id),
    name: text(row.name, 200, { required: true }),
    section: text(row.section, 200, { required: true }),
    props: recordProperties(row.props_json),
  }));
  const inventoryIds = new Set(inventory.map(({ id }) => id));
  const columns = new Set(db.prepare('PRAGMA table_info(shopping_items)').all().map(row => row.name));
  const shopping = db.prepare(`
    SELECT i.id, i.text, i.note, i.link, g.title AS group_title,
      ${columns.has('starred') ? 'i.starred' : '0 AS starred'},
      ${columns.has('inventory_item_id') ? 'i.inventory_item_id' : 'NULL AS inventory_item_id'},
      ${columns.has('origin') ? 'i.origin' : "'manual' AS origin"}
    FROM shopping_items i JOIN shopping_sections s ON i.section_id = s.id
    LEFT JOIN shopping_groups g ON i.group_id = g.id
    WHERE s.kind = 'active' AND i.done = 0
    ORDER BY s.position, s.id, g.position, i.position, i.id
  `).all().map(row => {
    const { label, embedded } = shoppingFields(row.text);
    const inventoryItemId = row.inventory_item_id == null ? null : positiveId(row.inventory_item_id);
    requireCondition(inventoryItemId === null || inventoryIds.has(inventoryItemId),
      'The source has a shopping row linked to missing inventory.');
    requireCondition(row.origin === 'manual' || row.origin === 'low',
      'The source has an unrecognized shopping origin.');
    return {
      id: positiveId(row.id),
      text: label,
      group: text(row.group_title, 200),
      note: text(row.note || embedded['یادداشت'], 1200),
      link: text(row.link || embedded['لینک'], 2048),
      starred: Boolean(row.starred),
      inventoryItemId,
      origin: row.origin,
    };
  });
  const purchased = db.prepare(`
    SELECT i.id, i.text, s.purchased_date, s.title, g.title AS group_title
    FROM shopping_items i JOIN shopping_sections s ON i.section_id = s.id
    LEFT JOIN shopping_groups g ON g.id = i.group_id
    WHERE s.kind = 'purchased'
    ORDER BY s.position, s.id, g.position, i.position, i.id
  `).all().map(row => ({
    id: positiveId(row.id),
    date: effectiveDate(row.purchased_date || row.title),
    text: shoppingFields(row.text).label,
    group: text(row.group_title, 200),
  }));
  const depleted = db.prepare(`
    SELECT id, name, props_json, status FROM depleted_items ORDER BY position, id
  `).all().map(row => {
    requireCondition(row.status === 'active' || row.status === 'bought',
      'The source has an unrecognized depleted item status.');
    const props = recordProperties(row.props_json);
    return {
      id: positiveId(row.id),
      name: text(row.name, 200, { required: true }),
      section: text(props.دسته, 200),
      status: row.status,
      props,
    };
  });
  const expenses = db.prepare(`
    SELECT id, date, store, category, item, CAST(round(amount * 100) AS INTEGER) AS cents
    FROM expense_rows WHERE round(amount * 100) <> 0 ORDER BY date, id
  `).all().map(row => {
    requireCondition(Number.isSafeInteger(row.cents) && row.cents && Math.abs(row.cents) <= 100000000,
      'A source ledger amount is outside the supported range.');
    return {
      id: positiveId(row.id),
      date: effectiveDate(row.date),
      store: text(row.store, 100, { required: true }),
      category: text(row.category, 100, { required: true }),
      item: text(row.item, 200, { required: true }),
      amountCents: row.cents,
    };
  });
  const favorites = db.prepare('SELECT id FROM recipes WHERE favorite <> 0 ORDER BY id').all()
    .map(({ id }) => text(id, 500, { required: true }));
  const learned = learnedCategories(db);
  const skipped = {
    completedWithoutArchive: db.prepare(`
      SELECT count(*) AS count FROM shopping_items i JOIN shopping_sections s ON i.section_id = s.id
      WHERE s.kind = 'active' AND i.done <> 0
    `).get().count,
    zeroCostTransactions: db.prepare('SELECT count(*) AS count FROM expense_rows WHERE round(amount * 100) = 0').get().count,
  };
  db.exec('COMMIT');
  return { version: 1, source: 'kitchen-v1', inventory, shopping, purchased, depleted, expenses, favorites, learned, skipped };
}

function writeExport(target, json) {
  requireCondition(Buffer.byteLength(json) <= maxBytes, 'The household export exceeds the migration size limit.');
  const destination = path.resolve(target);
  const directory = mkdtempSync(path.join(path.dirname(destination), '.kitchen-export-'));
  const temporary = path.join(directory, 'household.json');
  try {
    writeFileSync(temporary, json, { flag: 'wx', mode: 0o600 });
    linkSync(temporary, destination);
  } catch (error) {
    if (error.code === 'EEXIST') throw new ExportError('The output already exists. Choose a new output file.');
    throw error;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const [, , source, target, ...extra] = process.argv;
if (!source || !target || extra.length) {
  console.error('Usage: node v2/scripts/export-household.mjs SOURCE_DB OUTPUT_JSON');
  process.exitCode = 2;
} else {
  try {
    const db = new DatabaseSync(source, { readOnly: true });
    let exported;
    try {
      exported = exportState(db);
    } finally {
      db.close();
    }
    const { skipped, ...payload } = exported;
    writeExport(target, JSON.stringify(payload));
    const counts = Object.fromEntries(
      ['inventory', 'shopping', 'purchased', 'depleted', 'expenses', 'favorites'].map(key => [key, payload[key].length]),
    );
    const learned = Object.keys(payload.learned.inv).length + Object.keys(payload.learned.shop).length;
    console.log(JSON.stringify({ ...counts, learned, skipped }));
  } catch (error) {
    console.error(error instanceof ExportError ? error.message : 'Household export failed. Check the source database and output directory.');
    process.exitCode = 1;
  }
}
