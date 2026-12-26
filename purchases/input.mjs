import { ApiError, badInput, category, flag, inventoryProperty, object, text } from '../server/validation.mjs';
import { getExpensePeriod } from '../expenses/ledger.mjs';

export const maxPurchaseItems = 25;
export const maxPurchaseBytes = 16 * 1024;
export const maxBatchBytes = 256 * 1024;
const maxReceipts = 25;
const numbers = new Intl.NumberFormat('fa-IR');

const receiptKeys = {
  date: ['تاریخ'], store: ['فروشگاه'], receiptId: ['شناسه_رسید'],
  items: ['کالاها', 'اقلام'], total: ['مجموع', 'جمع_کل'], totalCents: [],
};
const lineKeys = {
  name: ['نام_کلی', 'نام_عمومی', 'نام'], details: ['نام_جزئی', 'جزئیات', 'مشخصات'],
  brand: ['برند'], quantity: ['مقدار'], amount: ['قیمت', 'مبلغ'], amountCents: [],
  section: ['دسته_موجودی'], category: ['دسته_هزینه'], useBy: ['تاریخ_انقضا'], pantry: ['موجودی'],
};

function keyMap(fields) {
  const keys = new Map();
  for (const [field, names] of Object.entries(fields)) {
    keys.set(field, field);
    for (const name of names) keys.set(name, field);
  }
  return keys;
}
const receiptAliases = keyMap(receiptKeys);
const lineAliases = keyMap(lineKeys);
export const knownFields = { receipt: receiptAliases, item: lineAliases };

function fields(value, aliases, label) {
  const result = {};
  for (const [key, entry] of Object.entries(object(value, label))) {
    const normalized = key.trim().replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\s‌]+/gu, '_');
    const field = aliases.get(normalized);
    if (!field) throw badInput(`کلید «${key.slice(0, 80)}» در قالب خرید شناخته نمی‌شود.`);
    if (Object.hasOwn(result, field)) throw badInput(`کلید «${field}» دوبار وارد شده است.`);
    result[field] = entry;
  }
  return result;
}

function digits(value) {
  return value.replace(/[۰-۹٠-٩]/gu, digit => String(digit.charCodeAt(0) & 15));
}

function dateValue(value, label) {
  const raw = digits(text(value, label, { limit: 10 }));
  const european = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/u.exec(raw);
  const date = european ? `${european[3]}-${european[2].padStart(2, '0')}-${european[1].padStart(2, '0')}` : raw;
  inventoryProperty('مصرف', date);
  getExpensePeriod(date.slice(0, 7));
  return date;
}

function cents(decimal, integer, limit) {
  if (decimal == null && integer == null) return undefined;
  let converted;
  if (decimal != null) {
    if (!['string', 'number'].includes(typeof decimal)) throw badInput('مبلغ خرید باید عدد باشد.');
    const normalized = digits(String(decimal).trim()).replace(/[٫,]/gu, '.').replace(/−/gu, '-');
    const parts = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/u.exec(normalized);
    if (!parts) throw badInput('مبلغ خرید حداکثر دو رقم اعشار دارد.');
    const [, sign, units, fraction = ''] = parts;
    converted = (sign === '-' ? -1 : 1) * (Number(units) * 100 + Number(fraction.padEnd(2, '0')));
  }
  const amount = integer ?? converted;
  if (!Number.isSafeInteger(amount) || Math.abs(amount) > limit) throw badInput('مبلغ از محدودهٔ مجاز خارج است.');
  if (converted !== undefined && converted !== amount) throw badInput('مبلغ اعشاری با مبلغ به سنت یکسان نیست.');
  return amount || 0;
}

function parseItem(value, sections) {
  const item = fields(value, lineAliases, 'قلم خرید');
  const name = text(item.name, 'نام عمومی');
  if (!/[\p{L}\p{N}]/u.test(name)) throw badInput('نام قلم باید دست‌کم یک حرف یا رقم داشته باشد.');
  const amountCents = cents(item.amount, item.amountCents, 100_000_000);
  const pantry = flag(item.pantry, 'موجودی', (amountCents ?? 0) >= 0);
  if (amountCents < 0 && pantry) throw badInput('برای تخفیف یا برگشت وجه، مقدار pantry باید false باشد.');
  return {
    name, amountCents, pantry,
    details: text(item.details, 'مشخصات', { optional: true, limit: 800 }) || undefined,
    brand: text(item.brand, 'برند', { optional: true, limit: 160 }) || undefined,
    quantity: text(item.quantity, 'مقدار', { optional: true }) || undefined,
    section: category(item.section, sections) || undefined,
    category: text(item.category, 'دستهٔ هزینه', { optional: true, limit: 100 }) || undefined,
    useBy: item.useBy == null || item.useBy === '' ? undefined : dateValue(item.useBy, 'تاریخ مصرف'),
  };
}

export function parsePurchase(value, sections, allowMissingDate = false) {
  const receipt = fields(value, receiptAliases, 'خرید');
  const store = text(receipt.store, 'فروشگاه', { limit: 100 });
  const missingDate = receipt.date == null || receipt.date === '';
  const date = allowMissingDate && missingDate ? '' : dateValue(receipt.date, 'تاریخ خرید');
  const receiptId = text(receipt.receiptId, 'شناسهٔ رسید', { optional: true }).replace(/\s+/gu, ' ') || undefined;
  if (!Array.isArray(receipt.items) || !receipt.items.length || receipt.items.length > maxPurchaseItems) {
    throw badInput(`هر خرید باید بین ۱ و ${numbers.format(maxPurchaseItems)} قلم داشته باشد.`);
  }
  const items = receipt.items.map((line, index) => {
    try {
      return parseItem(line, sections);
    } catch (error) {
      if (error instanceof ApiError) throw badInput(`قلم ${numbers.format(index + 1)}، ${error.message}`);
      throw error;
    }
  });
  const totalCents = cents(receipt.total, receipt.totalCents, 100_000_000 * maxPurchaseItems);
  if (totalCents !== undefined) {
    if (items.some(item => item.amountCents === undefined)) {
      throw badInput('برای بررسی مجموع فیش، قیمت همهٔ اقلام را وارد کنید.');
    }
    const sum = items.reduce((acc, item) => acc + item.amountCents, 0);
    if (sum !== totalCents) {
      throw badInput(`جمع اقلام ${(sum / 100).toFixed(2)} فرانک است. مجموع فیش ${(totalCents / 100).toFixed(2)} فرانک وارد شده است.`);
    }
  }
  return { date, store, receiptId, items, totalCents };
}

export function operationBody(purchase) {
  return JSON.stringify({ op: 'purchase.import', purchase });
}

export function prepareReceipts(value, sections, allowMissingDate = false) {
  const list = Array.isArray(value) ? value : [value];
  if (!list.length || list.length > maxReceipts) throw badInput(`در هر بار ورود بین ۱ و ${numbers.format(maxReceipts)} فیش وارد کنید.`);
  const receiptIds = new Set();
  return list.map((entry, index) => {
    try {
      const purchase = parsePurchase(entry, sections, allowMissingDate);
      if (purchase.receiptId) {
        if (receiptIds.has(purchase.receiptId)) throw badInput('شناسهٔ یک رسید در این مجموعه تکراری است.');
        receiptIds.add(purchase.receiptId);
      }
      const serialized = operationBody({ ...purchase, date: purchase.date || '2000-01-01' });
      if (new TextEncoder().encode(serialized).byteLength > maxPurchaseBytes) {
        throw badInput('حجم این فیش از ۱۶ کیلوبایت بیشتر است. آن را در چند بخش وارد کنید.');
      }
      return purchase;
    } catch (error) {
      if (error instanceof ApiError && list.length > 1) throw badInput(`فیش ${numbers.format(index + 1)}، ${error.message}`);
      throw error;
    }
  });
}
