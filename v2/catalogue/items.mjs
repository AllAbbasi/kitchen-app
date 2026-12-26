import { normalizeFa } from '../../lib/categorize.mjs';
import { englishNames } from './names.mjs';

export const DETAILS_PROP = 'جزئیات';
export const PRICE_PROP = 'priceCents';
export const PURCHASED_PROP = 'خرید';
export const STOCKED_PROP = 'stockedOn';
const maxCents = 100_000_000;

// Prefer specific, non-interchangeable products before the general grocery name.
const productFamilies = [
  ['سیب‌زمینی شیرین', ['سیب زمینی شیرین', 'sweet potato', 'sweet potatoes', 'patate douce']],
  ['سیب‌زمینی', ['سیب زمینی', 'potatoes', 'potato', 'pommes de terre', 'pomme de terre', 'raclette kartoffeln', 'kartoffeln', 'kartoffel']],
  ['گوجه خشک', ['گوجه خشک شده', 'گوجه فرنگی خشک شده', 'گوجه فرنگی خشک', 'گوجه خشک', 'tomates sechees', 'sun dried tomatoes', 'dried tomatoes', 'getrocknete tomaten', 'pomodori secchi']],
  ['کنسرو گوجه‌فرنگی', ['کنسرو گوجه فرنگی', 'کنسرو گوجه', 'tomates concassees', 'diced tomatoes']],
  ['رب گوجه‌فرنگی', ['کنسانتره گوجه', 'رب گوجه فرنگی', 'رب گوجه', 'concentre de tomates', 'tomato paste']],
  ['پوره گوجه‌فرنگی', ['پوره گوجه فرنگی', 'پوره گوجه', 'پاساتا', 'passata', 'tomato puree']],
  ['سس گوجه‌فرنگی', ['سس گوجه فرنگی', 'سس گوجه', 'tomato sauce']],
  ['آب گوجه‌فرنگی', ['آب گوجه فرنگی', 'آب گوجه', 'tomato juice']],
  ['گوجه‌سبز', ['گوجه سبز']],
  ['گوجه‌فرنگی', ['گوجه فرنگی', 'گوجه', 'tomates', 'tomate', 'tomatoes', 'tomato']],
  ['شیر نارگیل', ['شیر نارگیل', 'coconut milk', 'lait de coco']],
  ['شیر بادام', ['شیر بادام', 'almond milk']],
  ['شیر سویا', ['شیر سویا', 'soy milk']],
  ['شیر جو دوسر', ['شیر جو دوسر', 'oat milk']],
  ['شیر', ['شیر', 'milk', 'lait', 'milch', 'latte vaccino']],
  ['ماست', ['ماست', 'yoghurt', 'yogurt', 'yogourt', 'joghurt']],
  ['تخم‌مرغ', ['تخم مرغ', 'eggs', 'oeufs', 'œufs', 'eier']],
  ['کره بادام‌زمینی', ['کره بادام زمینی', 'peanut butter']],
  ['کره گیاهی', ['کره گیاهی', 'مارگارین', 'margarine']],
  ['کره', ['کره', 'beurre', 'butter']],
  ['پنیر گرویر', ['پنیر گرویر', 'گرویر', 'le gruyere', 'gruyere', 'groviera']],
  // Each kind of cheese is its own product: one does not stand in for another.
  ['پنیر پارمزان', ['پنیر پارمزان', 'پارمزان', 'پنیر پارمسان', 'پارمسان', 'پارمیجانو', 'parmesan', 'parmigiano']],
  ['پنیر پکورینو', ['پنیر پکورینو', 'پکورینو', 'pecorino']],
  ['پنیر فتا', ['پنیر فتا', 'فتا', 'feta']],
  ['پنیر چدار', ['پنیر چدار', 'چدار', 'cheddar']],
  ['پنیر گودا', ['پنیر گودا', 'گودا', 'gouda']],
  ['پنیر امنتال', ['پنیر امنتال', 'امنتال', 'emmental', 'emmentaler']],
  ['پنیر ریکوتا', ['پنیر ریکوتا', 'ریکوتا', 'ricotta']],
  ['ماسکارپونه', ['ماسکارپونه', 'پنیر ماسکارپونه', 'mascarpone']],
  ['پنیر حلومی', ['پنیر حلومی', 'حلومی', 'halloumi']],
  ['پنیر کاتیج', ['پنیر کاتیج', 'کاتیج', 'cottage cheese', 'cottage c']],
  ['پنیر خامه‌ای', ['پنیر خامه ای', 'cream cheese']],
  ['پنیر تازه', ['پنیر تازه', 'fromage frais']],
  ['موزارلا', ['پنیر موزارلا', 'موزارلا', 'mozzarella']],
  ['پیاز ترشی', ['پیاز کوچک ترشی', 'پیاز کوچک مخصوص ترشی', 'پیاز ترشی', 'پیازترشی']],
  ['پیازچه', ['پیازچه', 'پیاز بهاره', 'oignons de printemps', 'spring onions']],
  ['پیاز', ['پیاز', 'oignons', 'onions']],
  ['سیر', ['سیر', 'ail', 'garlic']],
  ['قارچ', ['قارچ', 'champignons', 'mushrooms']],
  ['بادمجان', ['بادمجان', 'بادنجان', 'aubergine', 'eggplant']],
  ['اسفناج', ['اسفناج', 'epinards', 'spinach', 'spinat', 'spinaci']],
  ['زنجبیل', ['زنجبیل', 'gingembre', 'ginger']],
  ['فلفل دلمه‌ای', ['فلفل دلمه ای', 'فلفل دلمه', 'فلفل قرمز کاپیا', 'فلفل کاپیا', 'poivrons kapija', 'bell pepper']],
  ['انبه خشک', ['انبه خشک شده', 'انبه خشک', 'mangues sechees', 'dried mango']],
  ['انبه', ['انبه', 'mangue', 'mango']],
  ['بادام‌زمینی', ['بادام زمینی', 'cacahuetes', 'peanuts', 'erdnusse', 'arachidi']],
  ['بادام هندی', ['بادام هندی', 'noix de cajou', 'cashews']],
  ['سینه مرغ', ['سینه مرغ', 'chicken breast', 'poulet filet']],
  ['ران مرغ', ['ران مرغ', 'chicken thighs']],
  ['گوشت چرخ‌کرده', ['گوشت چرخ کرده', 'گوشت چرخکرده', 'viande hachee', 'ground beef']],
  ['گوشت خورشتی گاو', ['گوشت خورشتی گاو', 'ragout de boeuf']],
  ['تن ماهی', ['کنسرو تن ماهی', 'تن ماهی', 'thon', 'tuna', 'canned tuna', 'thunfischkonserve', 'tonno in scatola']],
  ['ماهی دودی', ['ماهی دودی', 'smoked fish']],
  ['مرغ', ['مرغ', 'poulet', 'chicken']],
  ['نان تست', ['نان تست', 'نون تست', 'toast bread', 'pain de mie', 'toastbrot', 'pane da toast']],
  ['نان باگت', ['نان باگت', 'باگت', 'baguette']],
  ['نان نیمه‌سفید', ['نان نیمه سفید', 'pain mi blanc']],
  ['نان تیره', ['نان تیره', 'pain bis']],
  ['نان حلقه‌ای', ['نان حلقه ای', 'couron farine']],
  ['پاستا', ['پاستا', 'ماکارونی', 'pasta', 'pates']],
  ['نودل برنجی', ['نودل برنجی', 'نودل برنج', 'rice noodle', 'rice noodles', 'nouilles de riz']],
  ['برنج', ['برنج', 'riz', 'rice']],
  ['کنسرو لوبیا سفید', ['کنسرو لوبیا سفید', 'haricots blancs']],
  ['آب‌لیمو', ['آب لیمو', 'jus de citron', 'lemon juice']],
  ['آب پرتقال', ['آب پرتقال', 'jus d orange', 'orange juice']],
  ['سس پستو', ['سس پستو', 'pesto']],
  ['کچاپ', ['کچاپ', 'سس کچاپ', 'ketchup']],
  ['خردل', ['خردل', 'moutarde', 'mustard']],
  ['روغن زیتون', ['روغن زیتون', 'huile d olive', 'olive oil']],
  ['روغن کنجد', ['روغن کنجد', 'sesame oil']],
  ['زیتون', ['زیتون', 'olives']],
  ['شکلات', ['شکلات', 'ferrero rocher', 'chocolate', 'chocolat']],
  ['مافین', ['مینی مافین', 'مافین', 'mini muffins', 'muffin']],
  ['پاستیل', ['پاستیل', 'haribo']],
  ['کوکی', ['کوکی', 'cookies']],
  ['کیسه زباله', ['کیسه زباله', 'sacs poubelle', 'garbage bags']],
  ['بالشت', ['بالشت', 'بالش']],
  ['کبریت', ['کبریت', 'allumettes', 'matches']],
  ['دئودورانت', ['دئودورانت', 'deodorant']],
  ['کفگیر', ['کفگیر', 'spatule', 'spatula', 'pfannenwender', 'spatola']],
  ['خمیردندان', ['خمیردندان', 'خمیر دندان', 'dentifrice', 'toothpaste', 'zahnpasta', 'dentifricio']],
  ['کفش', ['کفش']],
  ['شورت ورزشی', ['شورت ورزشی']],
];
const trim = (value) => String(value ?? '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  .replace(/\s+/g, ' ').trim();
const latinDigits = (value) => value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
  .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));

function keyText(value) {
  return normalizeFa(latinDigits(String(value ?? '')).normalize('NFKD').replace(/\p{M}/gu, ''));
}

const families = productFamilies.flatMap(([name, aliases]) =>
  [...new Set([name, ...aliases].map(keyText))].map((alias) => ({ name, alias })))
  .sort((a, b) => b.alias.length - a.alias.length);

const exactProductNames = new Map(families.map(({ alias, name }) => [alias, name]));
// Additional translations are exact aliases only. E.g. "apple" must not
// absorb apple juice just because it starts with the same word.
for (const [fa, en] of englishNames) {
  for (const word of [fa, en]) exactProductNames.set(keyText(word), fa);
}
for (const [en, fa] of Object.entries({
  apple: 'سیب', orange: 'پرتقال', banana: 'موز', egg: 'تخم‌مرغ', carrot: 'هویج', chickpea: 'نخود', 'sweet peppers': 'فلفل دلمه‌ای',
  'basmati rice': 'برنج', 'feta cheese': 'پنیر فتا', 'cherry tomatoes': 'گوجه‌فرنگی', 'bell peppers': 'فلفل دلمه‌ای',
})) exactProductNames.set(en, fa);

export function exactProductName(value) {
  return exactProductNames.get(keyText(value));
}

// Pasta shapes are one product; the shape stays in the details. They are not aliases,
// so price history still compares penne with penne.
const pastaShapes = ['اسپاگتی', 'پنه', 'فوزیلی', 'فارفاله', 'تالیاتله', 'فتوچینی', 'لینگوینی', 'ریگاتونی',
  'spaghetti', 'penne', 'fusilli', 'farfalle', 'tagliatelle', 'fettuccine', 'linguine', 'rigatoni'].map(keyText);

export function mergeDetails(...parts) {
  const details = [];
  for (const part of parts.flat(Infinity)) {
    for (const raw of trim(part).split(/\s*·\s*/)) {
      const key = keyText(raw);
      if (!key || details.some((previous) => keyText(previous) === key)) continue;
      details.push(raw);
    }
  }
  return details.join(' · ');
}

export function identifyProduct(value, { originalCatalogue = false } = {}) {
  const raw = trim(value).replace(/\[(?:یادداشت|لینک)::[^\]]*\]/g, '').trim();
  const segments = raw.split(/\s+[—–]\s+/);
  const translated = segments.length > 1 && /[a-z]/i.test(segments[0]) && /\p{Script=Arabic}/u.test(segments.at(-1));
  const candidate = trim(translated ? segments.at(-1) : segments[0]);
  const key = keyText(candidate);
  const family = families.find(({ alias, name }) => (!originalCatalogue || name !== 'نودل برنجی') &&
    (key === alias || key.startsWith(alias + ' ')));
  const trailing = candidate.match(/^(.+?)\s+([\d۰-۹٠-٩]+(?:[.,٫][\d۰-۹٠-٩]+)?\s*(?:kg|ml|g|l|گرمی?|کیلو(?:گرم|یی)?|میلی[\s‌-]*لیتری?|لیتری?|عددی?|بسته))$/iu);
  const exact = originalCatalogue ? undefined : exactProductNames.get(key);
  const base = trailing ? trim(trailing[1]) : candidate;
  const shape = !originalCatalogue && pastaShapes.some(word => key === word || key.startsWith(word + ' '));
  const name = shape ? 'پاستا' : exact ?? family?.name ?? (originalCatalogue ? base : exactProductName(base) ?? base);
  const variant = shape ? candidate : exact && !family ? (key === keyText(name) ? '' : candidate)
    : family ? (key === family.alias && !/[a-z]/i.test(candidate) ? '' : candidate) : trailing?.[2];
  return { name: name || raw, details: translated ? raw : mergeDetails(variant, segments.slice(1)) };
}

export function productKey(value) {
  const key = keyText(identifyProduct(value).name);
  return key || trim(value).toLowerCase();
}

// The public priceCents field is always integer CHF cents.
export function parseProductPrice(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maxCents ? value : null;
}

function parseLegacyPrice(value) {
  const raw = latinDigits(trim(value)).replace(/[٫,]/g, '.')
    .replace(/^(?:CHF|فرانک)\s*|\s*(?:CHF|فرانک)$/gi, '');
  const parts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!parts) return null;
  return parseProductPrice(Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0')));
}

export function productPriceCents(properties = {}) {
  if (Object.hasOwn(properties, PRICE_PROP)) return parseProductPrice(properties[PRICE_PROP]);
  return parseLegacyPrice(properties.قیمت);
}

export function productPurchasedOn(properties = {}) {
  const raw = latinDigits(trim(properties[PURCHASED_PROP]));
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw);
  if (!match || Number(match[1]) < 1700) return null;
  const formatted = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  const date = new Date(formatted + 'T12:00:00Z');
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== formatted ? null : formatted;
}

export function productDetails(properties = {}) {
  const notes = mergeDetails(properties[DETAILS_PROP], properties.برند, properties.مارک, properties.یادداشت);
  const quantity = typeof properties.مقدار === 'string' ? properties.مقدار.trim() : '';
  const includesQuantity = quantity && (' ' + keyText(notes) + ' ').includes(' ' + keyText(quantity) + ' ');
  return mergeDetails(notes, includesQuantity ? '' : quantity);
}

export function normalizeStock(value, properties = {}) {
  const { name, details } = identifyProduct(value);
  const props = { ...properties };
  const description = mergeDetails(props[DETAILS_PROP], details);
  if (description) props[DETAILS_PROP] = description;
  const price = productPriceCents(props);
  if (price !== null) {
    props[PRICE_PROP] = price;
    delete props.قیمت;
  }
  const purchasedOn = productPurchasedOn(props);
  if (purchasedOn) props[PURCHASED_PROP] = purchasedOn;
  return { name, props };
}

export function normalizeInventoryFromReceipts(inventory, receipts) {
  const evidence = new Map();
  for (const { date, store, item, amountCents } of receipts) {
    const parts = String(item ?? '').split(/\s+[—–]\s+/);
    if (parts.length < 2 || !Number.isSafeInteger(amountCents) || amountCents <= 0) continue;
    const description = keyText(parts.at(-1));
    const purchasedOn = productPurchasedOn({ [PURCHASED_PROP]: date });
    if (description.length < 12 || !purchasedOn) continue;
    const key = JSON.stringify([productKey(item), amountCents, description]);
    const matches = evidence.get(key) ?? new Map();
    matches.set(JSON.stringify([purchasedOn, keyText(store)]), { purchasedOn, store: trim(store) });
    evidence.set(key, matches);
  }
  return inventory.map((lot) => {
    const stock = { ...lot, ...normalizeStock(lot.name, lot.props) };
    const amountCents = productPriceCents(stock.props);
    if (amountCents === null) return stock;
    const knownDate = productPurchasedOn(stock.props);
    const matches = new Map();
    for (const detail of trim(stock.props[DETAILS_PROP]).split(/\s*·\s*/)) {
      const key = JSON.stringify([productKey(stock.name), amountCents, keyText(detail)]);
      for (const [identity, receipt] of evidence.get(key) ?? []) {
        if (!knownDate || knownDate === receipt.purchasedOn) matches.set(identity, receipt);
      }
    }
    if (matches.size !== 1) return stock;
    const [receipt] = matches.values();
    stock.props[PURCHASED_PROP] = receipt.purchasedOn;
    if (receipt.store && receipt.store !== 'نامشخص') {
      stock.props[DETAILS_PROP] = mergeDetails(stock.props[DETAILS_PROP], receipt.store);
    }
    return stock;
  });
}

export function confirmedPurchaseEvidence(expenses, today, depleted = []) {
  const latest = new Map();
  const anchor = Date.parse(today + 'T12:00:00Z');
  for (const { date, item, amountCents } of expenses) {
    const age = (anchor - Date.parse(date + 'T12:00:00Z')) / 86_400_000;
    if (!Number.isInteger(age) || age < 0 || age > 30 ||
        !Number.isSafeInteger(amountCents) || !amountCents || !/\s+[—–]\s+/.test(item)) continue;
    const product = identifyProduct(item);
    const key = productKey(product.name);
    if (!key || date < (latest.get(key)?.date ?? '')) continue;
    if (amountCents < 0 && date === latest.get(key)?.date) {
      latest.set(key, { date, priceCents: amountCents });
    } else if (date !== latest.get(key)?.date || latest.get(key)?.priceCents >= 0) {
      latest.set(key, { date, ...product, priceCents: amountCents });
    }
  }
  const active = Array.isArray(depleted) ? depleted.filter((row) => row.status === 'active') : depleted.active;
  for (const { name, props } of active ?? []) {
    const key = productKey(name);
    const purchase = latest.get(key);
    const removedOn = productPurchasedOn({ [PURCHASED_PROP]: props?.تاریخ });
    if (purchase && (!removedOn || removedOn >= purchase.date)) latest.delete(key);
  }
  return new Map([...latest].filter(([, purchase]) => purchase.priceCents > 0));
}
