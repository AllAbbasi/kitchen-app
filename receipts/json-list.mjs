import { knownFields, maxBatchBytes, maxPurchaseItems, parsePurchase } from '../purchases/input.mjs';
import { ApiError, badInput } from '../server/validation.mjs';

// Names other tools give the same fields.
const synonyms = new Map(Object.entries({
  item: 'name', product: 'name', title: 'name', نام_کالا: 'name', کالا: 'name', محصول: 'name',
  qty: 'quantity', count: 'quantity', تعداد: 'quantity', price: 'amount', cost: 'amount', shop: 'store',
}));
const plain = value => ['string', 'number'].includes(typeof value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const looksLikeJson = text => /^(?:\uFEFF|```(?:json)?\s*)?[[{]/iu.test(text);

function known(value, kind) {
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.trim().replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\s\u200c]+/gu, '_').toLowerCase();
    const field = knownFields[kind].get(key.trim()) ?? knownFields[kind].get(synonyms.get(normalized) ?? normalized);
    if (field && entry != null && !Object.hasOwn(result, field)) result[field] = entry;
  }
  return result;
}

function line(value) {
  if (plain(value)) return { name: String(value) };
  if (!isObject(value)) throw badInput('هر قلم باید نام داشته باشد.');
  const item = known(value, 'item');
  // Shelves are worked out from the name, as for every other list.
  delete item.section;
  for (const field of ['name', 'details', 'brand', 'quantity']) if (plain(item[field])) item[field] = String(item[field]);
  return item;
}

/**
 * Reads a list or one receipt in JSON. Accepts ["شیر"], [{"name": "شیر"}], {"شیر": 2}
 * and the website's purchase format. Unknown keys are ignored because everything is shown before saving.
 */
export function readJsonList(text) {
  if (new TextEncoder().encode(text).length > maxBatchBytes) throw badInput('JSON باید کمتر از ۲۵۶ کیلوبایت باشد.');
  let value;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/u, '').trim().replace(/^```(?:json)?\s*|\s*```$/giu, ''));
  } catch {
    throw new ApiError(422, 'JSON ناقص یا نادرست است.');
  }
  if (Array.isArray(value) && value.length === 1 && isObject(value[0]) && Array.isArray(known(value[0], 'receipt').items)) [value] = value;
  if (Array.isArray(value) && value.some(row => isObject(row) && Array.isArray(known(row, 'receipt').items))) {
    throw badInput('هر بار یک فیش بفرستید.');
  }
  let receipt = {};
  let rows = value;
  if (isObject(value)) {
    receipt = known(value, 'receipt');
    if (Array.isArray(receipt.items)) rows = receipt.items;
    else if (known(value, 'item').name !== undefined) rows = [value];
    else if (Object.values(value).every(plain)) rows = Object.entries(value).map(([name, quantity]) => ({ name, quantity }));
  }
  if (!Array.isArray(rows) || !rows.length) throw badInput('کالایی در JSON پیدا نشد.');
  if (rows.length > maxPurchaseItems) throw badInput('هر بار حداکثر ۲۵ قلم بفرستید.');

  const { items } = parsePurchase({ store: '-', date: '2000-01-01', items: rows.map(line) });
  const store = plain(receipt.store) ? String(receipt.store).trim().slice(0, 100) : '';
  const date = plain(receipt.date) ? parsePurchase({ store: '-', date: String(receipt.date), items: [{ name: 'x' }] }).date : null;
  const printed = receipt.total ?? undefined;
  const priced = items.every(item => item.amountCents != null);
  const totalCents = printed !== undefined || receipt.totalCents !== undefined
    ? parsePurchase({ store: '-', date: '2000-01-01', items: [{ name: 'x', amount: printed, amountCents: receipt.totalCents }] }).items[0].amountCents
    : priced ? items.reduce((sum, item) => sum + item.amountCents, 0) : null;
  return { store, date, totalCents, items, purchase: Boolean(store) || items.some(item => item.amountCents != null) };
}
