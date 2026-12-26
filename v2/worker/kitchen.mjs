import { currentSection, FALLBACK_SECTION, inferInventorySection, isEssentialItem, LEGACY_SECTIONS, sectionRank, SHOP_GROUPS } from '../../lib/categorize.mjs';
import { daysBetween } from '../../lib/date.mjs';
import {
  DETAILS_PROP, PRICE_PROP, PURCHASED_PROP, confirmedPurchaseEvidence, identifyProduct,
  mergeDetails, normalizeInventoryFromReceipts, normalizeStock, parseProductPrice,
  productDetails, productKey, productPriceCents, productPurchasedOn,
} from '../catalogue/items.mjs';
import { purchaseSections as inventorySections, receiptHistoryGroup, receiptItemDetails, receiptTargets } from '../purchases/model.mjs';
import { ApiError, badInput, category, flag, inventoryProperty, object, props, ref, storeNames, text } from '../server/validation.mjs';

const shoppingTitle = 'لیست خرید';
const lowKey = 'در حال اتمام';
const lowNote = 'از موجودی — در حال اتمام';
const catalogueVersion = 2;
const dateInZurich = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' });
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const clean = (value) => value.trim().replace(/\s+/g, ' ');

function emptyState() {
  return {
    catalogueVersion,
    inventory: [],
    shopping: [],
    purchased: [],
    depleted: [],
    reconciledShopping: [],
    learned: { inv: {}, shop: {} },
    inventoryId: 0,
    shoppingId: 0,
  };
}

function todayInZurich() {
  const parts = Object.fromEntries(dateInZurich.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function completedView(entry) {
  return {
    name: entry.text,
    details: entry.details || '',
    priceCents: entry.priceCents ?? null,
    date: entry.date,
  };
}

function snapshot(state, today) {
  const sections = inventoryCategories(state);
  const inventory = sections.map((title) => ({
    title,
    items: state.inventory.filter((item) => item.section === title)
      .map(({ id, name, props: properties }) => ({
        id,
        name,
        props: properties,
        low: Boolean(properties[lowKey]),
        details: productDetails(properties),
        priceCents: productPriceCents(properties),
        purchasedOn: productPurchasedOn(properties),
      })),
  }));
  const shoppingItems = state.shopping.map((item) => ({
    ...item,
    label: item.text,
    done: false,
    link: item.link || '',
    details: item.details || '',
    priceCents: item.priceCents ?? null,
    low: item.origin === 'low' || state.inventory.some((stock) => stock.id === item.inventoryItemId && Boolean(stock.props[lowKey])),
  }));
  const shopGroups = shoppingCategories(state);
  const shopping = [{
    title: shoppingTitle,
    items: shoppingItems.filter((item) => !item.group),
    groups: shopGroups.map((title) => ({ title, items: shoppingItems.filter((item) => item.group === title) })),
  }];
  const expiring = state.inventory.flatMap(({ id, name, section, props: properties }) => {
    const due = properties.مصرف || properties.انقضا;
    const days = daysBetween(today, due || '');
    if (days === null || days > 4) return [];
    return [{ id, name, section, due, days, opened: properties.بازشده || null }];
  }).sort((a, b) => a.days - b.days);
  const days = new Map();
  for (const entry of state.purchased) {
    let day = days.get(entry.date);
    if (!day) {
      day = { title: `خریده شد — ${entry.date}`, items: [], groups: [] };
      days.set(entry.date, day);
    }
    if (!entry.group) {
      day.items.push(completedView(entry));
      continue;
    }
    let group = day.groups.find(({ title }) => title === entry.group);
    if (!group) {
      group = { title: entry.group, items: [] };
      day.groups.push(group);
    }
    group.items.push(completedView(entry));
  }
  const purchased = [...days.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, day]) => day);
  const depleted = { active: [], bought: [] };
  for (const { name, section, status, props: properties } of state.depleted) {
    depleted[status].push({ name, section, essential: isEssentialItem(name, section), props: properties });
  }
  return { today, inventory, shopping, expiring, purchased, depleted, shopGroups, inventorySections: sections, stores: state.stores ?? {} };
}

function lookup(items, reference, key) {
  const matches = typeof reference === 'object'
    ? items.filter((item) => item.id === reference.id)
    : items.filter((item) => productKey(item[key]) === productKey(reference));
  if (!matches.length) throw new ApiError(404, 'قلم پیدا نشد.');
  if (matches.length > 1) throw new ApiError(409, 'چند قلم با این نام وجود دارد. یک قلم مشخص را انتخاب کنید.');
  return matches[0];
}

function learned(state, kind, name) {
  const label = productKey(name);
  const choices = state.learned[kind];
  return Object.hasOwn(choices, label) ? choices[label] : '';
}

function teach(state, kind, name, section) {
  const label = productKey(name);
  if (label) {
    Object.defineProperty(state.learned[kind], label, { value: section, writable: true, enumerable: true, configurable: true });
  }
}

function matchInventory(name, inventory) {
  const key = productKey(name);
  return inventory.filter((item) => productKey(item.name) === key);
}

function matchShopping(state, name) {
  const key = productKey(name);
  return state.shopping.filter((item) => productKey(item.text) === key);
}

function clearLow(state, name) {
  for (const stock of matchInventory(name, state.inventory)) delete stock.props[lowKey];
}

function update(stock, updates) {
  for (const [key, value] of Object.entries(updates)) {
    if (value === '' || value == null) delete stock.props[key];
    else stock.props[key] = value;
  }
}

function markReplenished(state, name, today) {
  const key = productKey(name);
  for (const item of state.depleted) {
    if (item.status === 'active' && productKey(item.name) === key) {
      item.status = 'bought';
      if (today) item.props[PURCHASED_PROP] = today;
    }
  }
}

function addInventory(state, name, section, updates, today, explicitSection) {
  const item = { id: ++state.inventoryId, name, section, props: {} };
  update(item, { stockedOn: today, ...updates });
  state.inventory.push(item);
  markReplenished(state, name, today);
  if (explicitSection) teach(state, 'inv', name, section);
}

function makeShoppingRow(state, text, group, { note = '', details = '', priceCents = null, inventoryItemId = null, requestedOn } = {}) {
  return {
    id: ++state.shoppingId,
    requestedOn,
    text,
    group,
    note,
    details,
    priceCents,
    inventoryItemId,
    origin: inventoryItemId ? 'low' : 'manual',
    starred: false,
  };
}

function reconcileShopping(state, items, reason, date) {
  const ids = new Set(items.map((item) => item.id));
  if (!ids.size) return;
  state.shopping = state.shopping.filter((item) => !ids.has(item.id));
  state.reconciledShopping.push(...items.map((item) => ({ ...item, reason, ...(date ? { date } : {}) })));
}

function isIntentionalLow(item, matches) {
  return item.inventoryItemId != null || item.origin === 'low' || matches.some((stock) => Boolean(stock.props[lowKey]));
}

function normalizeCartItem(item) {
  const { name, props: properties } = normalizeStock(item.text, {
    [DETAILS_PROP]: item.details,
    ...(item.priceCents != null ? { [PRICE_PROP]: item.priceCents } : {}),
    قیمت: item.قیمت,
  });
  return { ...item, text: name, details: properties[DETAILS_PROP] || '', priceCents: productPriceCents(properties) };
}

function migrateCatalogue(state, transactions, today) {
  state.inventory = normalizeInventoryFromReceipts(state.inventory, transactions);
  state.shopping = state.shopping.map(normalizeCartItem);
  state.purchased = state.purchased.map(normalizeCartItem);
  state.depleted = state.depleted.map((item) => ({ ...item, ...normalizeStock(item.name, item.props) }));
  state.reconciledShopping = (state.reconciledShopping || []).map(normalizeCartItem);
  for (const kind of ['inv', 'shop']) {
    const original = Object.entries(state.learned[kind]);
    state.learned[kind] = Object.create(null);
    for (const [label, section] of original) {
      if (label === productKey(label) || !learned(state, kind, label)) teach(state, kind, label, section);
    }
  }
  const evidence = confirmedPurchaseEvidence(transactions, today, state.depleted);
  const historyKeys = new Set(state.purchased.map((entry) => JSON.stringify([productKey(entry.text), entry.date])));
  const stocked = [];
  const fulfilled = new Map();
  for (const item of state.shopping) {
    const lots = matchInventory(item.text, state.inventory);
    if (isIntentionalLow(item, lots)) continue;
    const purchase = evidence.get(productKey(item.text));
    if (purchase) {
      const day = fulfilled.get(purchase.date) || [];
      day.push(item);
      fulfilled.set(purchase.date, day);
      const identity = JSON.stringify([productKey(purchase.name), purchase.date]);
      if (!historyKeys.has(identity)) {
        addHistory(state, purchase.name, purchase.date, item.group || receiptHistoryGroup(purchase.name),
          purchase.details, purchase.priceCents);
        historyKeys.add(identity);
      }
    } else if (lots.length) {
      stocked.push(item);
    }
  }
  reconcileShopping(state, stocked, 'already-stocked');
  for (const [date, items] of fulfilled) reconcileShopping(state, items, 'receipt-evidence', date);
}

// Version 2 reorganised the shelves and gave the shopping list the same ones.
function migrateSections(state) {
  for (const item of [...state.inventory, ...state.depleted]) {
    item.section = currentSection(item.section, item.name);
    if (item.props.دسته) item.props.دسته = currentSection(item.props.دسته, item.name);
  }
  for (const item of [...state.shopping, ...state.purchased, ...(state.reconciledShopping || [])]) {
    item.group = currentSection(item.group, item.text);
  }
  for (const choices of Object.values(state.learned)) {
    for (const [name, section] of Object.entries(choices)) choices[name] = currentSection(section, name);
  }
  // Requests used to copy the brand and size of the finished pack.
  for (const row of state.shopping) {
    const copied = [...state.inventory, ...state.depleted]
      .some(item => productKey(item.name) === productKey(row.text) && item.props[DETAILS_PROP] === row.details);
    if (copied || row.origin === 'low') row.details = '';
  }
}

function unlinkShopping(state, stock, keepRequest = false) {
  const next = matchInventory(stock.name, state.inventory)
    .find(item => item.id !== stock.id && item.props[lowKey]);
  state.shopping = state.shopping.filter((item) => {
    if (item.inventoryItemId !== stock.id &&
        !(keepRequest && item.origin === 'low' && productKey(item.text) === productKey(stock.name))) return true;
    if (next && !state.shopping.some(row => row.inventoryItemId === next.id)) {
      item.inventoryItemId = next.id;
      return true;
    }
    if (!keepRequest && item.origin === 'low' && !item.starred) return false;
    if (item.origin === 'low') item.origin = 'manual';
    item.inventoryItemId = null;
    if (item.note === lowNote) item.note = '';
    return true;
  });
}

function resolveInventorySection(state, name) {
  return learned(state, 'inv', name) || inferInventorySection(name);
}

function resolveShoppingGroup(state, name) {
  const stock = matchInventory(name, state.inventory)[0];
  return learned(state, 'shop', name) || stock?.section || resolveInventorySection(state, name);
}

function detailsValue(value) {
  return text(value, 'جزئیات', { optional: true, limit: 1200 });
}

function priceValue(value) {
  if (value == null) return null;
  const cents = parseProductPrice(value);
  if (cents === null) throw badInput('قیمت را به سنت و در محدودهٔ مجاز وارد کنید.');
  return cents;
}

function productInput(value) {
  const product = identifyProduct(clean(text(value, 'نام قلم')));
  if (!/[\p{L}\p{N}]/u.test(product.name)) throw badInput('نام قلم باید دست‌کم یک حرف یا رقم داشته باشد.');
  return product;
}

export function inventoryCategories(state) {
  return [...new Set([...inventorySections, ...state.inventory.map((item) => item.section)])]
    .sort((a, b) => sectionRank(a) - sectionRank(b));
}

function shoppingCategories(state) {
  return [...new Set([...SHOP_GROUPS, ...state.shopping.map((item) => item.group).filter(Boolean)])];
}

function sectionInput(value, sections, name) {
  return currentSection(category(value, [...sections, ...LEGACY_SECTIONS]), name);
}

// Every pack of a product shares one shelf, on the shopping list too.
function moveProduct(state, name, section) {
  for (const item of matchInventory(name, state.inventory)) item.section = section;
  for (const row of matchShopping(state, name)) row.group = section;
  teach(state, 'inv', name, section);
  teach(state, 'shop', name, section);
}

// With "all", an operation covers every pack of the referenced product.
function targets(state, body) {
  const reference = ref(body, 'name');
  if (!flag(body.all, 'همهٔ بسته‌ها', false)) return [lookup(state.inventory, reference, 'name')];
  const name = typeof reference === 'string' ? reference : lookup(state.inventory, reference, 'name').name;
  const packs = matchInventory(name, state.inventory);
  if (!packs.length) throw new ApiError(404, 'قلم پیدا نشد.');
  // Finish a linked low pack last so its request, priority and notes survive.
  const linked = new Set(state.shopping.map(item => item.inventoryItemId));
  return packs.sort((a, b) => Number(linked.has(a.id)) - Number(linked.has(b.id)));
}

function fields(value) {
  // Explicit top-level fields control their typed values. Older callers can
  // still submit Persian property names under props.
  const updates = props(value.props);
  if (value.details !== undefined) updates[DETAILS_PROP] = detailsValue(value.details);
  if (value.priceCents !== undefined) {
    updates[PRICE_PROP] = priceValue(value.priceCents);
    updates.قیمت = null;
  }
  return updates;
}

function addHistory(state, name, date, group, details, priceCents) {
  state.purchased.push({ date, text: name, group, details, priceCents });
}

function purchaseDetails(item, pantry, body, values) {
  const suppliedPrice = pantry?.priceCents !== undefined ? pantry.priceCents : body.priceCents;
  const priceCents = suppliedPrice === undefined
    ? productPriceCents(values)
    : priceValue(suppliedPrice);
  return {
    details: mergeDetails(detailsValue(body.details), values[DETAILS_PROP]) || item.details || '',
    priceCents,
    quantity: values.مقدار || '',
    brand: values.برند || '',
  };
}

function restock(state, row, pantry, values, details, today) {
  const section = sectionInput(pantry.section, inventoryCategories(state), row.text);
  const existing = matchInventory(row.text, state.inventory);
  const linked = existing.find((item) => item.id === row.inventoryItemId);
  const resolved = section || linked?.section || (existing.length === 1 ? existing[0].section : '') ||
    resolveInventorySection(state, row.text) || row.group || FALLBACK_SECTION;
  const line = {
    name: row.text,
    section: resolved,
    details: details.details,
    brand: details.brand,
    quantity: details.quantity,
    useBy: values.مصرف || values.انقضا || '',
    purchasedOn: today,
    amountCents: details.priceCents,
    pantry: true,
  };
  const { stock, section: target, updates } = receiptTargets(line, state.inventory, [row]);
  const { [PRICE_PROP]: _price, قیمت: _legacyPrice, ...otherValues } = values;
  const properties = { ...otherValues, ...updates, stockedOn: today };
  if (stock) {
    update(stock, properties);
  } else {
    addInventory(state, line.name, target, properties, today, Boolean(section));
  }
  return { section: target, restocked: Boolean(stock) };
}

export function applyPurchaseToKitchen(state, purchase) {
  let archived = 0;
  let historical = 0;
  const stockedOn = todayInZurich();
  for (const item of purchase.items) {
    if (item.amountCents < 0) continue;
    const { carts, stock, section, updates, historyOnly } = receiptTargets(item, state.inventory, state.shopping, state.depleted);
    const group = carts.find((cart) => cart.group)?.group || receiptHistoryGroup(item.name);
    const details = receiptItemDetails(item);
    addHistory(state, item.name, purchase.date, group, details, item.amountCents);
    if (historyOnly) {
      historical++;
      continue;
    }
    reconcileShopping(state, carts, 'receipt-purchase', purchase.date);
    archived += carts.length;
    if (!item.pantry) {
      markReplenished(state, item.name, purchase.date);
      if (carts.length) clearLow(state, item.name);
      continue;
    }
    if (stock) {
      update(stock, { ...updates, stockedOn });
      markReplenished(state, stock.name, purchase.date);
    } else {
      addInventory(state, item.name, section, { ...updates, stockedOn }, purchase.date, false);
    }
    clearLow(state, item.name);
  }
  return { items: purchase.items.length, expenses: purchase.costs.length, archived, historical, duplicate: false };
}

function updateStock(state, item, name, values, today) {
  const oldName = item.name;
  if (Object.hasOwn(values, 'قیمت')) delete item.props[PRICE_PROP];
  update(item, values);
  Object.assign(item, normalizeStock(name, item.props));
  if (productKey(oldName) === productKey(item.name)) return;
  for (const row of state.shopping.filter((candidate) => candidate.inventoryItemId === item.id)) {
    if (row.origin === 'low') row.text = item.name;
    else row.inventoryItemId = null;
  }
  if (item.props[lowKey]) return;
  const lots = matchInventory(item.name, state.inventory);
  const stocked = matchShopping(state, item.name).filter((row) => !isIntentionalLow(row, lots));
  reconcileShopping(state, stocked, 'pantry-renamed', today);
}

function finishStock(state, stock, addToShopping, today) {
  const last = matchInventory(stock.name, state.inventory).length === 1;
  if (last && addToShopping && !matchShopping(state, stock.name).length) {
    state.shopping.push(makeShoppingRow(state, stock.name, resolveShoppingGroup(state, stock.name), { requestedOn: today }));
  }
  unlinkShopping(state, stock, last);
  state.inventory = state.inventory.filter((item) => item.id !== stock.id);
  if (!last) return;
  // Close any imported depletion without inventing a purchase date.
  markReplenished(state, stock.name);
  const properties = { تاریخ: today, دلیل: 'تمام شد', دسته: stock.section };
  if (stock.props.مقدار) properties.مقدار = stock.props.مقدار;
  if (stock.props[DETAILS_PROP]) properties[DETAILS_PROP] = stock.props[DETAILS_PROP];
  state.depleted.push({ name: stock.name, section: stock.section, props: properties, status: 'active' });
}

const operations = {
  'inv.add': (state, body, today) => {
    const product = productInput(body.name);
    const { name, props: values } = normalizeStock(body.name, fields(body));
    const section = sectionInput(body.section, inventoryCategories(state), name);
    const resolved = section || resolveInventorySection(state, name);
    if (!resolved) return { needsCategory: true, name: product.name };
    addInventory(state, name, resolved, values, today, Boolean(section));
    clearLow(state, name);
    reconcileShopping(state, matchShopping(state, name), 'pantry-added', today);
    return { section: resolved };
  },
  'inv.set': (state, body, today) => {
    const items = targets(state, body);
    const values = fields(body);
    if (body.prop !== undefined && body.props === undefined) {
      const [key, value] = inventoryProperty(body.prop, body.value);
      values[key] = value;
    }
    const rename = body.id !== undefined && body.name !== undefined;
    if (rename) productInput(body.name);
    const section = sectionInput(body.section, inventoryCategories(state), rename ? body.name : items[0].name);
    for (const item of items) updateStock(state, item, rename ? body.name : item.name, values, today);
    if (section) moveProduct(state, items[0].name, section);
  },
  'inv.low': (state, body, today) => {
    const items = targets(state, body);
    const low = flag(body.low, 'در حال اتمام', true);
    if (!low) {
      for (const stock of items) {
        delete stock.props[lowKey];
        unlinkShopping(state, stock);
      }
      return false;
    }
    // One low pack is enough to request the product.
    const [stock] = items;
    stock.props[lowKey] = 'بله';
    const linked = state.shopping.find(item => item.inventoryItemId === stock.id) ??
      matchShopping(state, stock.name)[0];
    if (linked) {
      linked.inventoryItemId = stock.id;
      linked.requestedOn = today;
    } else {
      // The list needs the product, not the brand and size of the last pack.
      state.shopping.push(makeShoppingRow(state, stock.name, stock.section, {
        requestedOn: today, note: lowNote, inventoryItemId: stock.id,
      }));
    }
    return true;
  },
  'inv.remove': (state, body, today) => {
    const addToShopping = flag(body.addToShopping, 'افزودن به فهرست خرید', false);
    for (const stock of targets(state, body)) finishStock(state, stock, addToShopping, today);
  },
  'shop.add': (state, body, today, { allowUngrouped = false } = {}) => {
    const product = productInput(body.text);
    const name = product.name;
    const group = sectionInput(body.group, shoppingCategories(state), name);
    const note = text(body.note, 'یادداشت', { optional: true, limit: 1200 });
    const details = mergeDetails(product.details, detailsValue(body.details));
    const priceCents = priceValue(body.priceCents);
    const resolved = group || resolveShoppingGroup(state, name) || null;
    if (!resolved && !allowUngrouped) return { needsCategory: true, text: name };
    if (group) teach(state, 'shop', name, group);
    const lots = matchInventory(name, state.inventory);
    const low = lots.find((stock) => Boolean(stock.props[lowKey]));
    // What has to be bought is used up, unless it is only running low. keepStock puts a removed row back.
    const finished = !low && body.keepStock !== true && lots.length > 0;
    if (finished) for (const stock of lots) finishStock(state, stock, false, today);
    const pending = matchShopping(state, name);
    const existing = pending.find((item) => item.group === resolved) || pending[0];
    if (existing) {
      existing.requestedOn = today;
      existing.note = mergeDetails(existing.note, note);
      existing.details = mergeDetails(existing.details, details);
      if (body.priceCents !== undefined) existing.priceCents = priceCents;
      if (group) existing.group = group;
    } else {
      state.shopping.push(makeShoppingRow(state, name, resolved, { note, details, priceCents, inventoryItemId: low?.id, requestedOn: today }));
    }
    return { group: resolved, ...(finished && { finished }) };
  },
  'shop.star': (state, body) => {
    const item = lookup(state.shopping, ref(body, 'text'), 'text');
    item.starred = flag(body.starred, 'ضروری', true);
    return item.starred;
  },
  // Where we prefer to buy a product. It outlives the request.
  'shop.stores': (state, body) => {
    const key = productKey(productInput(body.text).name);
    const stores = storeNames(body.stores);
    const { [key]: _previous, ...others } = state.stores ?? {};
    state.stores = stores.length ? { ...others, [key]: stores } : others;
    return stores;
  },
  'shop.purchase': (state, body, today) => {
    const item = lookup(state.shopping, ref(body, 'text'), 'text');
    const pantry = body.pantry === undefined ? null : object(body.pantry, 'موجودی');
    const values = pantry ? fields(pantry) : {};
    const details = purchaseDetails(item, pantry, body, values);
    const result = pantry ? restock(state, item, pantry, values, details, today) : null;
    const pending = matchShopping(state, item.text);
    reconcileShopping(state, pending, 'shopping-purchase', today);
    clearLow(state, item.text);
    addHistory(state, item.text, today, item.group || receiptHistoryGroup(item.text),
      mergeDetails(details.details, details.brand, details.quantity), details.priceCents);
    markReplenished(state, item.text, today);
    return result;
  },
  'shop.remove': (state, body) => {
    const item = lookup(state.shopping, ref(body, 'text'), 'text');
    state.shopping = state.shopping.filter((row) => row.id !== item.id);
    if (!matchShopping(state, item.text).length) return clearLow(state, item.text);
    if (!item.inventoryItemId || state.shopping.some((row) => row.inventoryItemId === item.inventoryItemId)) return;
    const stock = state.inventory.find((stock) => stock.id === item.inventoryItemId);
    if (stock) delete stock.props[lowKey];
  },
};

// Telegram has no category picker. Unknown items can stay in the ungrouped
// list, using the same duplicate and detail handling as any other request.
export function applyTelegramShopping(state, items) {
  const today = todayInZurich();
  const before = state.shopping.length;
  const requested = new Set();
  const finished = [];
  for (const item of items) {
    requested.add(productKey(item.name));
    const result = operations['shop.add'](state, {
      text: item.name, details: mergeDetails(item.details, item.quantity),
    }, today, { allowUngrouped: true });
    if (result.finished) finished.push(item.name);
  }
  const added = state.shopping.length - before;
  return { added, existing: requested.size - added, finished };
}

// Telegram commits these changes with its one-use prompt and undo record in a D1 batch.
export function applyTelegramAction(state, ids, name) {
  if (!ids.length) {
    applyTelegramShopping(state, [{ name }]);
    return;
  }
  const today = todayInZurich();
  // Finish a linked low pack last so its request, priority and notes survive "finish all".
  const linked = new Set(state.shopping.map(item => item.inventoryItemId));
  const ordered = [...ids].sort((a, b) => Number(linked.has(a)) - Number(linked.has(b)));
  for (const id of ordered) {
    const stock = lookup(state.inventory, { id }, 'name');
    Object.assign(stock, normalizeStock(stock.name, stock.props));
    operations['inv.remove'](state, { id, addToShopping: true }, today);
  }
}

export async function readKitchen(db) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await db.prepare('SELECT revision, payload FROM kitchen_state WHERE id = 1').first();
    if (!row) return { state: emptyState(), revision: null };
    const state = JSON.parse(row.payload);
    if (state.catalogueVersion === catalogueVersion) return { state, revision: row.revision };
    if (state.catalogueVersion !== 1) {
      const today = todayInZurich();
      const { results: transactions } = await db.prepare(`SELECT date, store, item, amount_cents AS amountCents
        FROM v2_expenses
        WHERE date BETWEEN date(?, '-30 days') AND ?
        ORDER BY date, id`).bind(today, today).all();
      migrateCatalogue(state, transactions, today);
    }
    migrateSections(state);
    state.catalogueVersion = catalogueVersion;
    if (await writeKitchen(db, state, row.revision)) return { state, revision: row.revision + 1 };
  }
  throw new ApiError(409, 'هم‌زمان آشپزخانه تغییر کرد. لطفاً دوباره تلاش کنید.');
}

async function writeKitchen(db, state, revision) {
  const payload = JSON.stringify(state);
  const write = revision === null
    ? db.prepare('INSERT OR IGNORE INTO kitchen_state (id, revision, payload) VALUES (1, 0, ?)').bind(payload)
    : db.prepare('UPDATE kitchen_state SET revision = revision + 1, payload = ? WHERE id = 1 AND revision = ?').bind(payload, revision);
  const receipt = await write.run();
  return receipt.meta.changes === 1;
}

async function apply(db, value, today) {
  const body = object(value, 'درخواست');
  const action = text(body.op, 'عملیات');
  if (!Object.hasOwn(operations, action)) throw badInput('عملیات ناشناخته است.');

  // Reapply the operation to the latest state if a different request wrote first.
  for (let attempt = 0; attempt < 6; attempt++) {
    const { state, revision } = await readKitchen(db);
    if (action === "inv.remove" && body.expectedRevision !== undefined && body.expectedRevision !== revision) {
      throw new ApiError(409, "موجودی تغییر کرده است. دوباره تلاش کنید.");
    }
    const result = operations[action](state, body, today) ?? null;
    if (result?.needsCategory) return result;
    if (await writeKitchen(db, state, revision)) return result;
  }
  throw new ApiError(409, 'هم‌زمان آشپزخانه تغییر کرد. لطفاً دوباره تلاش کنید.');
}

async function readBody(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw badInput('درخواست JSON معتبر نیست.');
  }
  return body;
}

export async function getKitchenState(db) {
  const { state } = await readKitchen(db);
  return snapshot(state, todayInZurich());
}

export async function kitchenApi(request, env, url, parsedBody) {
  try {
    const today = todayInZurich();
    if (request.method === 'GET' && url.pathname === '/api/state') {
      return json(await getKitchenState(env.DB));
    }
    if (request.method === 'POST' && url.pathname === '/api/op') {
      const result = await apply(env.DB, parsedBody === undefined ? await readBody(request) : parsedBody, today);
      return json({ ok: true, result });
    }
    return json({ error: 'مسیر پیدا نشد.' }, 404);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: 'خطایی در سرور رخ داد.' }, 500);
  }
}
