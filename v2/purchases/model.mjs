import { classifyShopGroup, currentSection, FALLBACK_SECTION, inferInventorySection, INVENTORY_SECTIONS, LEGACY_SECTIONS, normalizeFa } from '../../lib/categorize.mjs';
import { daysBetween } from '../../lib/date.mjs';
import { expenseFields } from '../expenses/ledger.mjs';
import { ApiError, badInput } from '../server/validation.mjs';
import { DETAILS_PROP, PRICE_PROP, PURCHASED_PROP, identifyProduct, mergeDetails,
  productDetails, productKey, productPriceCents, productPurchasedOn } from '../catalogue/items.mjs';
import { parsePurchase } from './input.mjs';
import { combinePurchaseQuantities } from './quantity.mjs';

export const purchaseSections = [...INVENTORY_SECTIONS, FALLBACK_SECTION];
export { maxPurchaseItems } from './input.mjs';

function clean(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function expenseCategory(name, section) {
  // Fingerprints of old receipts include this result. Keep it stable for a given name.
  const group = classifyShopGroup(name);
  if (section === 'خانه و نظافت' || group === 'خانه و نظافت') return 'خانه — مصرفی';
  if (section === 'بهداشت و شخصی' || ['بهداشت و شخصی', 'خانه و زندگی'].includes(group)) return 'شخصی';
  if (['خانه و زندگی', 'ابزار آشپزخانه'].includes(section) || group === 'ابزار آشپزخانه') return 'خانه — غیرمصرفی';
  return 'خوراک';
}

function normalizeLine(item, date, store) {
  const rawName = clean(item.name);
  if (!normalizeFa(rawName)) throw badInput('نام قلم باید دست‌کم یک حرف یا رقم داشته باشد.');
  const { name, details: variant } = identifyProduct(rawName);
  const { details: suppliedDetails = '', brand = '', section = '', pantry, useBy = '', category: selectedCategory = '' } = item;
  const details = mergeDetails(variant, suppliedDetails, brand, store === 'نامشخص' ? '' : store);
  const amountCents = item.amountCents ?? null;
  const quantity = clean(item.quantity ?? '');
  const categoryName = selectedCategory || expenseCategory(name, section || inferInventorySection(name));
  const current = {
    name, details, brand, quantity, amountCents, section: currentSection(section, name),
    category: categoryName, useBy, pantry, purchasedOn: date,
  };
  const original = identifyProduct(rawName, { originalCatalogue: true });
  const previous = original.name === name && original.details === variant ? { ...current, section } : {
    ...current, section, name: original.name,
    details: mergeDetails(original.details, suppliedDetails, brand, store === 'نامشخص' ? '' : store),
    category: selectedCategory || expenseCategory(original.name, section || inferInventorySection(original.name)),
  };
  const legacyCategory = selectedCategory || expenseCategory(rawName, section || inferInventorySection(rawName));
  const legacy = suppliedDetails || brand ? null
    : { name: rawName, quantity, amountCents, section, category: legacyCategory, useBy, pantry };
  return { current, legacy, previous };
}

export function normalizePurchase(value, sections = purchaseSections) {
  // Saved receipt JSON may name a shelf from before the pantry was reorganised.
  const input = parsePurchase(value, [...sections, ...LEGACY_SECTIONS]);
  const { date, receiptId = '' } = input;
  const store = clean(input.store);
  const normalized = input.items.map(line => normalizeLine(line, date, store));
  const items = normalized.map((line) => line.current);
  const legacyItems = normalized.every((line) => line.legacy) ? normalized.map((line) => line.legacy) : null;
  const costs = items.filter((item) => item.amountCents)
    .map((item) => {
      const details = receiptItemDetails(item);
      const label = details ? `${item.name} — ${details}`.slice(0, 200) : item.name;
      return expenseFields({ item: label, date, store, category: item.category, amountCents: item.amountCents });
    });
  return { date, store, receiptId, items, costs, legacyItems,
    previousItems: normalized.map(line => line.previous), sourceItems: input.items };
}

async function hashReceipt(date, store, items) {
  const content = new TextEncoder().encode(JSON.stringify({ date, store, items }));
  const bytes = await crypto.subtle.digest('SHA-256', content);
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function purchaseIdentity({ date, store, receiptId, sourceItems, previousItems, legacyItems }) {
  // The same input must survive future changes to translations and inferred categories.
  // Keep the two older stored formats readable without rewriting a household's import log.
  const [fingerprint, previous, legacy] = await Promise.all([sourceItems, previousItems, legacyItems]
    .map(lines => lines && hashReceipt(date, store, lines)));
  const fingerprints = [...new Set([fingerprint, previous, legacy].filter(Boolean))];
  const key = receiptId ? `receipt:${receiptId}` : `sha256:${fingerprint}`;
  const keys = receiptId ? [key] : fingerprints.map(value => `sha256:${value}`);
  return { key, fingerprint, keys, fingerprints };
}

export function repeatedPurchase(record, fingerprints) {
  if (!record) return null;
  if (!fingerprints.includes(record.fingerprint)) {
    throw new ApiError(409, 'شناسهٔ این رسید قبلاً با اطلاعات دیگری ثبت شده است.');
  }
  return { ...JSON.parse(record.result_json), duplicate: true };
}

export function receiptItemDetails(item) {
  return productDetails({ [DETAILS_PROP]: item.details, مقدار: item.quantity });
}

export function receiptTargets(item, inventory, shopping, depleted = []) {
  const nameKey = productKey(item.name);
  const carts = item.amountCents < 0 ? [] : shopping.filter((row) => !row.done &&
    productKey(row.label || row.text) === nameKey);
  // A receipt entered late cannot fulfill a need recorded after that purchase.
  const historyOnly = carts.some(row => row.requestedOn > item.purchasedOn) ||
    depleted.some(row => productPurchasedOn({ [PURCHASED_PROP]: row.props?.تاریخ }) > item.purchasedOn &&
      productKey(row.name) === nameKey);
  if (historyOnly) return { carts: [], historyOnly: true };
  const named = inventory.filter((stock) => productKey(stock.name) === nameKey &&
    (!item.section || stock.section === item.section));
  const due = (stock) => stock.props.مصرف || stock.props.انقضا;
  // A priced line owns its original quantity, purchase date and price.
  const eligible = item.amountCents !== null ? [] : named.filter((stock) =>
    productPriceCents(stock.props) === null && productPurchasedOn(stock.props) === item.purchasedOn &&
    String(stock.props[DETAILS_PROP] || '') === item.details &&
    (item.useBy ? due(stock) && daysBetween(due(stock), item.useBy) === 0 : !due(stock)));
  const linked = eligible.filter((stock) => carts.some((cart) => stock.id === cart.inventoryItemId));
  let stock = linked.length === 1 ? linked[0] : eligible.length === 1 ? eligible[0] : null;
  const namedSections = [...new Set(named.map((entry) => entry.section))];
  const section = stock?.section || item.section || (namedSections.length === 1 ? namedSections[0] : '') ||
    inferInventorySection(item.name) || FALLBACK_SECTION;
  const updates = {};
  if (item.quantity) {
    const onHand = stock?.props.مقدار;
    const combined = onHand ? combinePurchaseQuantities(String(onHand), item.quantity) : item.quantity;
    if (combined == null) stock = null;
    updates.مقدار = combined ?? item.quantity;
  }
  if (item.useBy) updates.مصرف = item.useBy;
  if (item.purchasedOn) updates[PURCHASED_PROP] = item.purchasedOn;
  if (item.details) updates[DETAILS_PROP] = item.details;
  if (item.amountCents >= 0 && item.amountCents !== null) updates[PRICE_PROP] = item.amountCents;
  return { carts, stock, section, updates };
}

export function receiptHistoryGroup(name) {
  return classifyShopGroup(name) || 'متفرقه';
}
