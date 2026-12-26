import { normalizeFa } from '../../lib/categorize.mjs';
import { exactProductName, productKey } from '../catalogue/items.mjs';
import { parseQuantity } from '../purchases/quantity.mjs';
import { text } from '../server/validation.mjs';

const digits = (value) => value.replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));
export const priceSearchKey = (value) => normalizeFa(digits(value.normalize('NFKD')).replace(/\p{M}/gu, ''));

const storeNames = [
  ['Migros', 'میگروس', 'Migros Valais'],
  ['Denner', 'دنر', 'دنّر'],
  ['Lidl', 'لیدل'],
  ['Coop', 'کوپ'],
  ['ALDI', 'آلدی', 'Aldi Suisse', 'آلدی سوئیس'],
  ["OTTO'S", 'اتوس', 'اتوز', 'اوتو', 'اوتوز', 'Ottos'],
  ['Müller', 'مولر'],
  ['Action', 'اکشن'],
  ['Dosenbach', 'دوزنباخ'],
  ['Manor', 'مانور'],
  ['Decathlon', 'دکتلون', 'دیکاتلون'],
];
const storeAliases = new Map(storeNames.flatMap(([label, ...aliases]) =>
  [label, ...aliases].map(alias => [priceSearchKey(alias), label])));
const skipStore = new Set(['نامشخص', 'نامعلوم', 'بدون فروشگاه', 'unknown', 'other', 'متفرقه', 'n a']);
const separator = /\s+[—–]\s+/u;
const invoicePrefix = /^(?:فاکتور|receipt)\s*#?\s*\d+\s*\|\s*/iu;
const aggregate = /^(?:فاکتور|تراکنش|سبد خرید|چند قلم|مانده|تسویه|حمل|مرجوعی|تخفیف|خرید(?:های?)?|باقیمانده|receipt|discount|delivery|rounding|groceries|shopping|refund|payment|change)(?:\s|$)/iu;
const measurement = /(?<![\p{L}\d.,٫'’/])(?<value>\d{1,6}(?:[.,٫]\d{1,3})?)\s*(?<unit>کیلو[\s‌]*گرمی?|کیلو(?:یی)?|گرمی?|(?:(?:میلی|سانتی|دسی)[\s‌]*)?لیتری?|kg|g|ml|cl|dl|l)(?![\p{L}\d])/giu;
const count = /\d\s*(?:بسته|عددی?|تا(?:یی)?|قوطی|بطری|شیشه|کیسه|پاکت|packs?|pieces?|pcs?|portions?)(?!\p{L})|(?:pack of|تعداد)\s*\d+/iu;
const multiplier = /\d\s*[×*+x]|[×*+x]\s*\d/iu;
// These shopping aliases deliberately include a more specific variant or brand.
const keepVariant = new Set(['Ferrero Rocher', 'Haribo', 'Raclette Kartoffeln', 'Poivrons Kapija',
  'فلفل کاپیا', 'فلفل قرمز کاپیا'].map(priceSearchKey));

function retailer(value) {
  const first = value.split(separator, 1)[0];
  const head = priceSearchKey(first);
  if (!head || skipStore.has(head)) return null;
  return storeAliases.get(head) ?? (first === value ? head : priceSearchKey(value));
}

function measuredSize(match) {
  const { value, unit } = match.groups;
  const metric = unit.toLowerCase();
  const factor = { cl: 10, dl: 100, سانتی: 10, دسی: 100 }[metric.replace(/[\s‌]*لیتری?$/u, '')];
  const label = factor ? 'ml' : metric.replace(/(?:یی|(?<=م|ر)ی)$/u, '');
  const amount = parseQuantity(`${value} ${label}`);
  if (!amount || amount.valueInBase <= 0n) return null;
  return { unit: amount.dimension === 'mass' ? 'kg' : 'l', size: Number(amount.valueInBase) * (factor ?? 1) };
}

function measuredProduct(wording) {
  if (count.test(wording) || multiplier.test(wording)) return null;
  const sizes = [...wording.matchAll(measurement)];
  if (sizes.length < 1 || sizes.length > 2) return null;
  const first = sizes[0];
  // Incomplete fractions, ranges and grouped thousands are ambiguous.
  if (/\d(?:\s*[-–/]\s*|\s+)$/u.test(wording.slice(0, first.index))) return null;
  const amount = measuredSize(first);
  if (!amount) return null;
  if (sizes.length === 2) {
    // Historical receipts often repeat the same weight in a Persian translation.
    const [original, translation, ...other] = wording.split(' · ');
    if (!/[a-z]/iu.test(original) || !/\p{Script=Arabic}/u.test(translation ?? '') ||
        other.length || first.index >= original.length || sizes[1].index < original.length) return null;
    const repeated = measuredSize(sizes[1]);
    if (repeated?.unit !== amount.unit || repeated.size !== amount.size) return null;
  }
  return { ...amount, wording: wording.replace(measurement, '') };
}

function productLabel(wording) {
  const parts = [];
  for (const part of wording.split('·')) {
    const value = part.trim().replace(/[؛،,]+$/u, '').trim();
    if (!value) continue;
    const alias = exactProductName(value);
    const label = alias && !keepVariant.has(priceSearchKey(value)) ? alias : value;
    if (!parts.includes(label)) parts.push(label);
  }
  if (parts.length > 1 && parts[1].startsWith(parts[0] + ' ')) parts.shift();
  return parts.join(' · ');
}

function comparisonItem(item, shop, labels) {
  const raw = digits(item.trim()).replace(invoicePrefix, '');
  const [name, ...details] = raw.split(separator);
  if (!/\p{L}{2}/u.test(name) || aggregate.test(name)) return null;
  const parts = details.join(' — ').split(/\s+·\s+/u)
    .filter(part => part && part !== '1' && part !== shop.source && (/\d/u.test(part) || retailer(part) !== shop.key));
  const wording = [name, ...parts].join(' · ');
  const extraCount = parts.some(part => /^\d+(?:[.,٫]\d+)?$/u.test(part));
  const measured = extraCount ? null : measuredProduct(wording);
  const description = measured?.wording ?? wording;
  if (!labels.has(description)) {
    const label = productLabel(description);
    labels.set(description, { label, key: priceSearchKey(label) });
  }
  const { label, key } = labels.get(description);
  if (!key) return null;
  const unit = measured?.unit ?? 'line';
  return { id: unit + ':' + key, key, label, unit, size: measured?.size };
}

function median(costs) {
  costs.sort((a, b) => a - b);
  const middle = Math.floor(costs.length / 2);
  return costs.length % 2 ? costs[middle] : (costs[middle - 1] + costs[middle]) / 2;
}

function summarizeStore({ store, costs, lastDate, lastCents }) {
  return { store, medianCents: Math.round(median(costs)), lastCents, lastDate, samples: costs.length };
}

function reminderFor({ label, unit, stores }) {
  if (unit === 'line' || stores.size < 2) return null;
  const options = [];
  for (const { store, daily, lastDate } of stores.values()) {
    if (daily.size < 3) continue;
    // Each shopping day gets one vote, even when a promotion was bought in bulk.
    const costs = [...daily.values()].map(median);
    const medianCents = Math.round(median(costs));
    if (medianCents <= 0) continue;
    const tail = Math.floor(costs.length / 3);
    options.push({
      stats: { store, medianCents, days: daily.size, lastDate },
      lower: costs[tail], upper: costs[costs.length - tail - 1],
    });
  }
  options.sort((a, b) => a.stats.medianCents - b.stats.medianCents);
  const [first, second] = options;
  if (!second) return null;
  // Require at least two thirds of days at each store to support both gaps.
  const gap = second.lower - first.upper;
  if (gap < 20 || gap * 10 < second.lower) return null;
  return { key: priceSearchKey(label), unit, lower: first.stats, higher: second.stats };
}

export function shoppingReminder(reminders, name, details = '') {
  if (!reminders.length) return null;
  // Use the full product and variant, never a partial text match or the broader pantry family.
  const raw = details ? name + ' — ' + details : name;
  const product = comparisonItem(raw, { source: '', key: '' }, new Map());
  if (!product) return null;
  const matches = reminders.filter(entry => entry.key === product.key &&
    (product.unit === 'line' || product.unit === entry.unit));
  return matches.length === 1 ? matches[0] : null;
}

// Rows that describe a whole basket or a guess, not one product.
const notProduct = /تخمینی|بدون ریز اقلام/u;

// What we usually paid for each product and where, for the shopping list. This is
// looser than the price report: every variety of a product counts together.
export function productPrices(rows, today) {
  const products = new Map();
  const labels = new Map();
  for (const { date, store, item, amountCents } of rows) {
    if (amountCents <= 0 || date > today || notProduct.test(item)) continue;
    const raw = item.trim().replace(invoicePrefix, '');
    if (aggregate.test(raw)) continue;
    const key = productKey(raw);
    if (!key) continue;
    const head = retailer(store);
    const shopKey = head && (storeAliases.get(head) ?? storeAliases.get(priceSearchKey(head)) ?? head);
    const measured = comparisonItem(item, { key: shopKey, source: digits(store) }, labels);
    const product = products.get(key) ?? { key, daily: new Map(), stores: new Map() };
    products.set(key, product);
    product.daily.set(date, [...(product.daily.get(date) ?? []), amountCents]);
    if (!shopKey) continue;
    const shop = product.stores.get(shopKey) ?? {
      store: storeAliases.has(priceSearchKey(shopKey)) ? shopKey : store.split(separator, 1)[0].trim(),
      costs: [], units: { kg: [], l: [] }, lastDate: '',
    };
    product.stores.set(shopKey, shop);
    shop.costs.push(amountCents);
    if (measured?.size) shop.units[measured.unit].push(amountCents * 1_000_000 / measured.size);
    if (date > shop.lastDate) shop.lastDate = date;
  }
  return [...products.values()].map(({ key, daily, stores }) => {
    const shops = [...stores.values()];
    const measured = ['kg', 'l'].map(unit => ({ unit, count: shops.filter(({ units }) => units[unit].length).length }))
      .sort((a, b) => b.count - a.count)[0];
    const unit = measured.count ? measured.unit : null;
    const list = shops.map(({ store, costs, units, lastDate }) => ({
      store, lastDate, cents: Math.round(median(costs)),
      unitCents: unit && units[unit].length ? Math.round(median(units[unit])) : null,
    })).sort((a, b) => (a.unitCents ?? Infinity) - (b.unitCents ?? Infinity) || b.lastDate.localeCompare(a.lastDate));
    // Totals of unknown pack sizes cannot tell which shop is cheaper.
    const comparable = list.filter(({ unitCents }) => unitCents !== null);
    const best = comparable.length > 1
      ? comparable.filter(({ unitCents }) => unitCents <= comparable[0].unitCents * 1.05).map(({ store }) => store) : [];
    return { key, unit, cents: Math.round(median([...daily.values()].map(costs => median([...costs])))), stores: list, best };
  });
}

export function readPriceQuery(query) {
  return text(query, 'نام کالا', { optional: true, limit: 120 });
}

export function priceReport(rows, today, query = '') {
  const search = priceSearchKey(query);
  const terms = search.split(' ').filter(Boolean);
  const alias = exactProductName(query);
  const alternate = alias && !keepVariant.has(search) ? priceSearchKey(alias) : '';
  const groups = new Map();
  // Cache only within the current request. A year's ledger repeats many receipt labels.
  const retailers = new Map();
  const labels = new Map();
  for (const row of rows) {
    if (row.amountCents <= 0 || row.date > today) continue;
    if (!retailers.has(row.store)) {
      const key = retailer(row.store);
      const label = key && (storeAliases.get(priceSearchKey(key)) ?? row.store);
      retailers.set(row.store, key ? { key, label, source: digits(row.store), products: new Map() } : null);
    }
    const shop = retailers.get(row.store);
    if (!shop) continue;
    if (!shop.products.has(row.item)) shop.products.set(row.item, comparisonItem(row.item, shop, labels));
    const product = shop.products.get(row.item);
    if (!product) continue;
    if (alternate) {
      const name = ' ' + product.key + ' ';
      if (!name.includes(' ' + search + ' ') && !name.includes(' ' + alternate + ' ')) continue;
    } else if (terms.length && !terms.every(term => product.key.includes(term))) continue;

    const { id, label, unit, size } = product;
    if (!groups.has(id)) groups.set(id, { id, label, unit, stores: new Map(), latest: row.date, samples: 0 });
    const group = groups.get(id);
    if (row.date > group.latest) group.latest = row.date;
    group.samples++;
    const cost = size ? row.amountCents * 1_000_000 / size : row.amountCents;
    const sample = group.stores.get(shop.key) ?? { store: shop.label, costs: [], lastDate: '', daily: new Map() };
    if (row.date > sample.lastDate) {
      sample.lastDate = row.date;
      sample.lastCents = Math.round(cost);
    }
    sample.costs.push(cost);
    if (size && !terms.length) {
      const day = sample.daily.get(row.date) ?? [];
      day.push(cost);
      sample.daily.set(row.date, day);
    }
    group.stores.set(shop.key, sample);
  }

  const all = [...groups.values()];
  let results = all;
  if (!terms.length) {
    const crossStore = all.filter(group => group.stores.size > 1);
    results = crossStore.length ? crossStore : all.filter(group => group.samples > 1);
  }
  results.sort((a, b) => Number(b.unit !== 'line') - Number(a.unit !== 'line') || b.stores.size - a.stores.size ||
    b.latest.localeCompare(a.latest) || a.label.localeCompare(b.label));
  const items = results.slice(0, 16).map(({ id, label, unit, stores }) => ({
    id, label, unit,
    stores: [...stores.values()].map(summarizeStore)
      .sort((a, b) => unit === 'line' ? b.lastDate.localeCompare(a.lastDate)
        : a.medianCents - b.medianCents || b.samples - a.samples || a.store.localeCompare(b.store))
      .slice(0, 8),
  }));
  const reminders = terms.length ? [] : all.map(reminderFor).filter(Boolean);
  const products = terms.length ? [] : productPrices(rows, today);
  return { today, capped: rows.length === 2500, items, reminders, products };
}
