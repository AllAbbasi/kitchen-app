import { classifyShopGroup, normalizeFa, SHOP_GROUPS } from '../../lib/categorize.mjs';
import { expenseFields } from '../expenses/ledger.mjs';
import { purchaseSections } from '../purchases/model.mjs';
import { ApiError, badInput, flag, object, text } from '../server/validation.mjs';
import { readKitchen } from '../worker/kitchen.mjs';

const source = 'kitchen-v1';
const importKey = `legacy:${source}`;
const lowKey = 'در حال اتمام';
const dangerousProps = new Set(['__proto__', 'constructor', 'prototype']);
const maxRows = 2000;
const maxBodyBytes = 250 * 1024;
const encoder = new TextEncoder();

function id(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw badInput('شناسهٔ دادهٔ قدیمی نامعتبر است.');
  return value;
}

function optionalText(value, label, limit = 200) {
  return text(value, label, { optional: true, limit });
}

function date(value) {
  const input = text(value, 'تاریخ', { limit: 10 });
  const parsed = new Date(`${input}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== input) throw badInput('تاریخ دادهٔ قدیمی معتبر نیست.');
  return input;
}

function properties(value) {
  const pairs = Object.entries(object(value, 'ویژگی‌های قدیمی'));
  if (pairs.length > 40) throw badInput('تعداد ویژگی‌های یک قلم قدیمی بیش از حد مجاز است.');
  return Object.fromEntries(pairs.sort(([left], [right]) => left < right ? -1 : Number(left !== right))
    .map(([key, entry]) => {
      if (!key || key.length > 100 || dangerousProps.has(key)) throw badInput('نام ویژگی قدیمی معتبر نیست.');
      if (entry !== null && typeof entry !== 'boolean' && !Number.isFinite(entry) &&
          !(typeof entry === 'string' && entry.length <= 2000)) throw badInput('مقدار ویژگی قدیمی معتبر نیست.');
      return [key, entry];
    }));
}

function rows(value, convert) {
  if (!Array.isArray(value) || value.length > maxRows) throw badInput('تعداد ردیف‌های دادهٔ قدیمی بیش از حد مجاز است.');
  const result = value.map((row) => convert(object(row, 'ردیف قدیمی'))).sort((left, right) => left.id - right.id);
  if (new Set(result.map((row) => row.id)).size !== result.length) throw badInput('شناسهٔ تکراری در دادهٔ قدیمی وجود دارد.');
  return result;
}

function stockSection(value) {
  return purchaseSections.find((name) => normalizeFa(name) === normalizeFa(value)) || 'مواد متفرقه';
}

function shoppingGroup(value) {
  return SHOP_GROUPS.find((name) => normalizeFa(name) === normalizeFa(value)) || null;
}

function learning(value, kind) {
  const entries = Object.entries(object(value ?? {}, 'دسته‌بندی‌های آموخته‌شده'));
  if (entries.length > maxRows) throw badInput('تعداد دسته‌بندی‌های قدیمی بیش از حد مجاز است.');
  return Object.fromEntries(entries.sort(([left], [right]) => left < right ? -1 : Number(left !== right)).flatMap(([key, value]) => {
    const label = normalizeFa(text(key, 'نام قلم آموخته‌شده'));
    const chosen = text(value, 'دسته‌بندی آموخته‌شده');
    if (!label || dangerousProps.has(label)) return [];
    const resolved = kind === 'inv' ? stockSection(chosen) : shoppingGroup(chosen);
    return resolved ? [[label, resolved]] : [];
  }));
}

function normalize(value) {
  const input = object(value, 'دادهٔ قدیمی');
  if (input.version !== 1 || input.source !== source) throw badInput('نسخه یا منبع دادهٔ قدیمی نامعتبر است.');
  if (!Array.isArray(input.favorites) || input.favorites.length > maxRows) {
    throw badInput('فهرست دستورهای دلخواه قدیمی معتبر نیست.');
  }
  const learned = object(input.learned ?? {}, 'دسته‌بندی‌های آموخته‌شده');
  return {
    inventory: rows(input.inventory, (row) => {
      const section = text(row.section, 'دستهٔ موجودی');
      const resolved = stockSection(section);
      const props = properties(row.props);
      if (normalizeFa(resolved) !== normalizeFa(section)) props['دستهٔ اصلی'] ??= section;
      return { id: id(row.id), name: text(row.name, 'نام قلم'), section: resolved, props };
    }),
    shopping: rows(input.shopping, (row) => {
      const label = text(row.text, 'قلم خرید', { limit: 500 });
      const group = optionalText(row.group, 'دستهٔ خرید');
      const note = optionalText(row.note, 'یادداشت', 1600);
      return {
        id: id(row.id),
        text: label,
        group: shoppingGroup(group) || classifyShopGroup(label) || null,
        note,
        link: optionalText(row.link, 'لینک', 2048),
        starred: flag(row.starred, 'ضروری', false),
        inventoryItemId: row.inventoryItemId == null ? null : id(row.inventoryItemId),
        origin: optionalText(row.origin, 'منبع قلم', 50) || 'manual',
      };
    }),
    purchased: rows(input.purchased, (row) => ({
      id: id(row.id),
      date: date(row.date),
      text: text(row.text, 'قلم خریداری‌شده', { limit: 500 }),
      group: optionalText(row.group, 'دستهٔ خرید') || 'متفرقه',
    })),
    depleted: rows(input.depleted, (row) => {
      if (!['active', 'bought'].includes(row.status)) throw badInput('وضعیت قلم تمام‌شده نامعتبر است.');
      return {
        id: id(row.id),
        name: text(row.name, 'نام قلم'),
        section: optionalText(row.section, 'دستهٔ موجودی'),
        status: row.status,
        props: properties(row.props),
      };
    }),
    expenses: rows(input.expenses, (row) => {
      const [date, store, category, item, amountCents] = expenseFields(row);
      return { id: id(row.id), date, store, category, item, amountCents };
    }),
    favorites: [...new Set(input.favorites.map((entry) => text(entry, 'شناسهٔ دستور', { limit: 500 })))].sort(),
    learned: { inv: learning(learned.inv, 'inv'), shop: learning(learned.shop, 'shop') },
  };
}

function fingerprintValue(value) {
  const bytes = encoder.encode(JSON.stringify(value));
  if (bytes.byteLength > maxBodyBytes) throw new ApiError(413, 'حجم دادهٔ قدیمی بیش از حد مجاز است.');
  return bytes;
}

function keyText(value) {
  return normalizeFa(value) || String(value ?? '').trim();
}

function identity(...values) {
  return JSON.stringify(values.map(keyText));
}

function stockKey({ section, name, props }) {
  const due = props.مصرف || props.انقضا;
  // Quantity and date delimit lots, so an import cannot replace newer stock.
  return JSON.stringify([keyText(section), keyText(name), String(due ?? '').trim(), String(props.مقدار ?? '').trim()]);
}

function shoppingKey({ group, text }) {
  return identity(group, text);
}

function purchasedKey({ date, group, text }) {
  return identity(date, group, text);
}

function depletedKey({ status, section, name, props }) {
  return identity(status, section, name, props.تاریخ, props.خرید);
}

function takeMatches(items, keyFor) {
  const index = new Map();
  for (const item of items) {
    const key = keyFor(item);
    const matches = index.get(key) ?? [];
    matches.push(item);
    index.set(key, matches);
  }
  return (item) => index.get(keyFor(item))?.shift();
}

function metadata(destination, incoming, skip) {
  for (const [key, value] of Object.entries(incoming)) {
    if (key !== skip && !Object.hasOwn(destination, key)) destination[key] = value;
  }
}

function mergeRows(incoming, existing, keyFor, add, match = () => {}) {
  const take = takeMatches(existing, keyFor);
  let matched = 0;
  for (const row of incoming) {
    const prior = take(row);
    if (prior) {
      match(prior, row);
      matched += 1;
    } else {
      existing.push(add(row));
    }
  }
  return { received: incoming.length, added: incoming.length - matched, matched };
}

function mergeKitchen(state, input) {
  const inventoryIds = new Map();
  const inventory = mergeRows(input.inventory, state.inventory, stockKey, (row) => {
    const created = { id: ++state.inventoryId, name: row.name, section: row.section, props: row.props };
    inventoryIds.set(row.id, created.id);
    return created;
  }, (prior, row) => {
    inventoryIds.set(row.id, prior.id);
    metadata(prior.props, row.props, lowKey);
  });
  const shopping = mergeRows(input.shopping, state.shopping, shoppingKey, (row) => ({
    ...row, id: ++state.shoppingId, inventoryItemId: inventoryIds.get(row.inventoryItemId) || null,
  }), (prior, row) => {
    // A cloud entry stays authoritative for priority and existing details.
    prior.note ||= row.note;
    prior.link ||= row.link;
    prior.inventoryItemId ??= inventoryIds.get(row.inventoryItemId) || null;
  });
  const purchased = mergeRows(input.purchased, state.purchased, purchasedKey,
    ({ date, group, text }) => ({ date, group, text }));
  const depleted = mergeRows(input.depleted, state.depleted, depletedKey,
    ({ name, section, status, props }) => ({ name, section, status, props }),
    (prior, row) => metadata(prior.props, row.props));
  metadata(state.learned.inv, input.learned.inv);
  metadata(state.learned.shop, input.learned.shop);
  return { source, inventory, shopping, purchased, depleted, duplicate: false };
}

const readMarker = 'SELECT fingerprint, result_json FROM purchase_imports WHERE import_key = ?';
const claim = `
  INSERT INTO purchase_imports (import_key, fingerprint, attempt, result_json)
  SELECT ?, ?, ?, ?
  WHERE (SELECT revision FROM kitchen_state WHERE id = 1) IS ?
  ON CONFLICT(import_key) DO NOTHING
`;
const claimed = 'EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = ? AND attempt = ?)';
const saveKitchen = `
  INSERT INTO kitchen_state (id, revision, payload)
  SELECT 1, 0, ? WHERE ${claimed}
  ON CONFLICT(id) DO UPDATE SET revision = revision + 1, payload = excluded.payload
`;
const expenseRows = `
  SELECT json_extract(value, '$.id') AS legacy_id,
    json_extract(value, '$.date') AS date, json_extract(value, '$.store') AS store,
    json_extract(value, '$.category') AS category, json_extract(value, '$.item') AS item,
    json_extract(value, '$.amountCents') AS amount_cents
  FROM json_each(?)
`;
const matchExpenses = `
  WITH incoming AS (${expenseRows}),
  ranked_incoming AS (
    SELECT *, row_number() OVER (PARTITION BY date, store, category, item, amount_cents ORDER BY legacy_id) AS position
    FROM incoming
  ),
  ranked_hosted AS (
    SELECT *, row_number() OVER (PARTITION BY date, store, category, item, amount_cents ORDER BY id) AS position
    FROM v2_expenses WHERE legacy_source IS NULL
  )
  UPDATE v2_expenses SET legacy_source = ?, legacy_id = ranked_incoming.legacy_id
  FROM ranked_incoming JOIN ranked_hosted USING (date, store, category, item, amount_cents, position)
  WHERE v2_expenses.id = ranked_hosted.id AND ${claimed}
`;
const addExpenses = `
  WITH incoming AS (${expenseRows})
  INSERT INTO v2_expenses(date, store, category, item, amount_cents, legacy_source, legacy_id)
  SELECT incoming.date, incoming.store, incoming.category, incoming.item, incoming.amount_cents, ?, incoming.legacy_id
  FROM incoming
  WHERE ${claimed} AND NOT EXISTS (
    SELECT 1 FROM v2_expenses AS prior WHERE prior.legacy_source = ? AND prior.legacy_id = incoming.legacy_id
  )
  ORDER BY incoming.legacy_id
`;
const addFavorites = `
  INSERT INTO recipe_favorites (recipe_id)
  SELECT value FROM json_each(?) WHERE ${claimed}
  ON CONFLICT(recipe_id) DO NOTHING
`;

function recordCount(entity) {
  return `UPDATE purchase_imports
    SET result_json = json_set(result_json,
      '$.${entity}.received', ?,
      '$.${entity}.added', changes(),
      '$.${entity}.matched', ? - changes())
    WHERE import_key = ? AND attempt = ?`;
}

async function marker(db) {
  return db.prepare(readMarker).bind(importKey).first();
}

export async function getLegacyImportStatus(db) {
  const row = await marker(db);
  return row ? JSON.parse(row.result_json) : null;
}

function replay(row, fingerprint) {
  if (!row) return null;
  if (row.fingerprint !== fingerprint) throw new ApiError(409, 'دادهٔ آشپزخانهٔ قدیمی قبلاً با محتوای دیگری منتقل شده است.');
  return { ...JSON.parse(row.result_json), duplicate: true };
}

export async function mergeLegacyHousehold(db, value) {
  const input = normalize(value);
  const digest = await crypto.subtle.digest('SHA-256', fingerprintValue(input));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const expenses = JSON.stringify(input.expenses);
  const favorites = JSON.stringify(input.favorites);

  for (let attempt = 0; attempt < 6; attempt++) {
    const prior = replay(await marker(db), fingerprint);
    if (prior) return prior;
    const { state, revision } = await readKitchen(db);
    const summary = mergeKitchen(state, input);
    const payload = JSON.stringify(state);
    if (encoder.encode(payload).byteLength > 1_800_000) {
      throw new ApiError(413, 'حجم موجودی و سوابق خرید پس از ادغام بیش از حد مجاز است.');
    }
    const token = crypto.randomUUID();
    // Every dependent write is guarded by the same claim, inside one D1 transaction.
    const [receipt] = await db.batch([
      db.prepare(claim).bind(importKey, fingerprint, token, JSON.stringify(summary), revision),
      db.prepare(saveKitchen).bind(payload, importKey, token),
      db.prepare(matchExpenses).bind(expenses, source, importKey, token),
      db.prepare(addExpenses).bind(expenses, source, importKey, token, source),
      db.prepare(recordCount('expenses')).bind(input.expenses.length, input.expenses.length, importKey, token),
      db.prepare(addFavorites).bind(favorites, importKey, token),
      db.prepare(recordCount('favorites')).bind(input.favorites.length, input.favorites.length, importKey, token),
    ]);
    if (receipt.meta.changes === 1) return getLegacyImportStatus(db);
  }

  const prior = replay(await marker(db), fingerprint);
  if (prior) return prior;
  throw new ApiError(409, 'هم‌زمان آشپزخانه تغییر کرد. انتقال را دوباره انجام دهید.');
}
