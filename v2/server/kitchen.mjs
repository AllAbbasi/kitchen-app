import { getDb, tx } from '../../lib/db.mjs';
import * as store from '../../lib/store.mjs';
import { currentSection, FALLBACK_SECTION, LEGACY_SECTIONS, sectionRank, SHOP_GROUPS } from '../../lib/categorize.mjs';
import { todayISO } from '../../lib/date.mjs';
import { DETAILS_PROP, PRICE_PROP, identifyProduct, mergeDetails, normalizeStock, productDetails, productKey, productPriceCents } from '../catalogue/items.mjs';
import { purchaseSections, receiptHistoryGroup, receiptTargets } from '../purchases/model.mjs';
import {
  clearProductLow, ensureCatalogue, explicitProductFields, finishStock, inventoryProduct, inventoryProducts,
  inventoryRecords, isIntentionalLow, lastInsertedShoppingId, markReplenished, matchingPending, moveProduct, moveRequest, priceInput,
  productPacks, purchasedProducts,
  recordProductPurchase, removePending, setProductLow, shoppingProduct, shoppingProducts, updateShoppingMetadata,
  updateStockProduct,
} from './catalogue.mjs';
import { ApiError, badInput, category, flag, inventoryProperty, object, props, ref, storeNames, text } from './validation.mjs';
export { ApiError } from './validation.mjs';

const ids = { includeIds: true };
const storesKey = 'v2_product_stores';

function chosenStores(db) {
  return JSON.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(storesKey)?.value ?? '{}');
}

function inventorySections(inventory = store.inventoryView()) {
  return [...new Set([...purchaseSections, ...inventory.map((section) => section.title)])]
    .sort((a, b) => sectionRank(a) - sectionRank(b));
}

function sectionInput(value, sections, name) {
  return currentSection(category(value, [...sections, ...LEGACY_SECTIONS]), name);
}

// With "all", an operation covers every pack of the referenced product.
function targets(db, body) {
  const reference = ref(body, 'name');
  if (!flag(body.all, 'همهٔ بسته‌ها', false)) return [inventoryProduct(reference)];
  const packs = productPacks(db, typeof reference === 'string' ? { name: reference } : inventoryProduct(reference));
  if (!packs.length) throw new ApiError(404, 'قلم موجودی پیدا نشد.');
  return packs;
}

function stockFields(body) {
  const { [PRICE_PROP]: price, ...fields } = body.props === undefined ? {} : object(body.props, 'ویژگی‌ها');
  const given = props(fields);
  if (price !== undefined) given[PRICE_PROP] = priceInput(price);
  return { ...given, ...explicitProductFields(body) };
}

function productInput(value) {
  const rawName = text(value, 'نام قلم');
  if (!/[\p{L}\p{N}]/u.test(identifyProduct(rawName).name)) {
    throw badInput('نام قلم باید دست‌کم یک حرف یا رقم داشته باشد.');
  }
  return rawName;
}

function recipeRow(id) {
  const row = getDb().prepare('SELECT title, body_md FROM recipes WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'دستور پیدا نشد.');
  return row;
}

export function recipeDetail(value) {
  const id = text(value, 'شناسهٔ دستور', { limit: 500 });
  const { body_md: markdown } = recipeRow(id);
  const db = getDb();
  return {
    markdown,
    ingredients: db.prepare('SELECT text FROM recipe_ingredients WHERE recipe_id = ? ORDER BY position, id')
      .all(id).map((row) => row.text),
    steps: db.prepare('SELECT name, text FROM recipe_steps WHERE recipe_id = ? ORDER BY position, id').all(id),
  };
}

export function kitchenState() {
  const db = ensureCatalogue();
  const inventory = inventoryProducts();
  return {
    today: todayISO(),
    inventory,
    expiring: store.expiring(4, ids),
    shopping: shoppingProducts(db),
    purchased: purchasedProducts(db),
    depleted: store.depletedView(),
    shopGroups: SHOP_GROUPS,
    inventorySections: inventorySections(inventory),
    stores: chosenStores(db),
  };
}

export function recipeList() {
  return store.recipesList();
}

function purchase(body) {
  const reference = ref(body, 'text');
  const pantry = body.pantry === undefined ? null : object(body.pantry, 'موجودی');
  const values = pantry ? stockFields(pantry) : {};
  const explicit = explicitProductFields(body);
  return tx((db) => {
    const item = shoppingProduct(db, reference);
    const name = item.label;
    const section = pantry ? sectionInput(pantry.section, inventorySections(), name) : '';
    const date = todayISO();
    const priceCents = Object.hasOwn(values, PRICE_PROP) ? values[PRICE_PROP] :
      Object.hasOwn(explicit, PRICE_PROP) ? explicit[PRICE_PROP] : productPriceCents(values);
    const details = mergeDetails(item.details, explicit[DETAILS_PROP], values[DETAILS_PROP]);
    const carts = [item, ...matchingPending(db, name).filter((row) => row.id !== item.id)];
    let result = null;
    if (pantry) {
      const inventory = inventoryRecords();
      const named = inventory.filter((entry) => productKey(entry.name) === productKey(name));
      const linked = named.find((entry) => entry.id === item.inventoryItemId);
      const resolved = section || linked?.section || (named.length === 1 ? named[0].section : '') ||
        store.inferInventorySection(name) || item.group || FALLBACK_SECTION;
      const line = {
        name, section: resolved, details, quantity: values.مقدار || '',
        useBy: values.مصرف || values.انقضا || '', purchasedOn: date, amountCents: priceCents,
      };
      const { stock, section: target, updates } = receiptTargets(line, inventory, carts);
      const properties = { ...values, ...updates, stockedOn: date };
      if (stock) updateStockProduct(db, stock, name, properties);
      else {
        const normalized = normalizeStock(name, properties);
        store.inventoryAdd(normalized.name, { section: target, props: normalized.props, teach: Boolean(section), date });
      }
      result = { section: target, restocked: Boolean(stock) };
    }
    clearProductLow(name);
    const purchaseDetails = productDetails({ ...values, [DETAILS_PROP]: details });
    recordProductPurchase(db, { name, details: purchaseDetails, priceCents }, {
      date, group: item.group || receiptHistoryGroup(name), carts,
    });
    return result;
  });
}

const operations = {
  'inv.add': (body) => {
    const rawName = productInput(body.name);
    const { name, props: updates } = normalizeStock(rawName, stockFields(body));
    const section = sectionInput(body.section, inventorySections(), name);
    const resolved = section || store.inferInventorySection(name);
    if (!resolved) return { needsCategory: true, name };
    return tx((db) => {
      store.inventoryAdd(name, { section: resolved, props: { ...updates, stockedOn: todayISO() }, teach: Boolean(section) });
      removePending(db, matchingPending(db, name), 'inventory_added', { clearLow: true });
      clearProductLow(name);
      markReplenished(db, name, todayISO());
      return { section: resolved };
    });
  },
  'inv.set': (body) => {
    ref(body, 'name');
    const updates = body.prop === undefined ? stockFields(body) : {
      ...Object.fromEntries([inventoryProperty(body.prop, body.value)]), ...explicitProductFields(body),
    };
    const rename = body.id !== undefined && body.name !== undefined ? productInput(body.name) : '';
    return tx((db) => {
      const items = targets(db, body);
      const section = sectionInput(body.section, inventorySections(), rename || items[0].name);
      let name;
      for (const item of items) {
        name = updateStockProduct(db, item, rename || item.name, updates);
        if (productKey(item.name) !== productKey(name) && !item.low) {
          const lots = inventoryRecords().filter((stock) => productKey(stock.name) === productKey(name));
          const stale = matchingPending(db, name).filter((row) => !isIntentionalLow(row, lots));
          removePending(db, stale, 'inventory_renamed');
        }
      }
      if (section) moveProduct(db, name, section);
      return null;
    });
  },
  'inv.low': (body) => {
    const low = flag(body.low, 'در حال اتمام', true);
    return tx(db => {
      // One low pack is enough to request the product.
      const items = targets(db, body).slice(0, low ? 1 : undefined);
      for (const item of items) setProductLow(db, item, low, todayISO());
      return low;
    });
  },
  'inv.remove': (body) => {
    const addToShopping = flag(body.addToShopping, 'افزودن به فهرست خرید', false);
    return tx(db => {
      for (const item of targets(db, body)) finishStock(db, item, addToShopping, todayISO());
    });
  },
  'shop.add': (body) => {
    const item = identifyProduct(productInput(body.text));
    const group = sectionInput(body.group, SHOP_GROUPS, item.name);
    const note = text(body.note, 'یادداشت', { optional: true, limit: 1200 });
    const details = mergeDetails(item.details, text(body.details, 'جزئیات', { optional: true, limit: 1200 }));
    const priceCents = priceInput(body.priceCents) ?? null;
    const resolved = group || store.inferShoppingGroup(item.name);
    if (!resolved) return { needsCategory: true, text: item.name };
    return tx((db) => {
      const lots = inventoryRecords().filter((stock) => productKey(stock.name) === productKey(item.name));
      const low = lots.find((stock) => stock.low);
      // What has to be bought is used up, unless it is only running low. keepStock puts a removed row back.
      const finished = !low && body.keepStock !== true && lots.length > 0;
      if (finished) for (const stock of lots) finishStock(db, stock, false, todayISO());
      const pending = matchingPending(db, item.name);
      const existing = pending.find((row) => row.group === resolved) || pending[0];
      const stamp = db.prepare('UPDATE shopping_items SET v2_requested_on = ? WHERE id = ?');
      if (existing) {
        stamp.run(todayISO(), existing.id);
        const reference = { id: existing.id };
        store.shoppingNote(reference, { note: mergeDetails(existing.note, note), link: existing.link });
        updateShoppingMetadata(db, existing.id, mergeDetails(existing.details, details),
          body.priceCents === undefined ? existing.priceCents : priceCents);
        if (group && group !== existing.group) moveRequest(db, existing.id, group);
        if (group) store.categoryLearn(item.name, 'shop', group);
        return { group: group || existing.group || resolved, ...(finished && { finished }) };
      }
      store.shoppingAdd(item.name, { group: resolved, note, teach: Boolean(group) });
      const id = lastInsertedShoppingId(db);
      stamp.run(todayISO(), id);
      updateShoppingMetadata(db, id, details, priceCents);
      if (low) db.prepare('UPDATE shopping_items SET inventory_item_id = ? WHERE id = ?').run(low.id, id);
      return { group: resolved, ...(finished && { finished }) };
    });
  },
  'shop.star': (body) => {
    const item = shoppingProduct(getDb(), ref(body, 'text'));
    return store.shoppingStar({ id: item.id }, flag(body.starred, 'ضروری', true));
  },
  // Where we prefer to buy a product. It outlives the request.
  'shop.stores': (body) => {
    const key = productKey(identifyProduct(productInput(body.text)).name);
    const stores = storeNames(body.stores);
    return tx((db) => {
      const { [key]: _previous, ...others } = chosenStores(db);
      db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(storesKey, JSON.stringify(stores.length ? { ...others, [key]: stores } : others));
      return stores;
    });
  },
  'shop.purchase': purchase,
  'shop.remove': (body) => {
    return tx(db => {
      const item = shoppingProduct(db, ref(body, 'text'));
      store.shoppingRemove({ id: item.id });
      if (!matchingPending(db, item.label).length) clearProductLow(item.label);
    });
  },
  'recipe.favorite': (body) => {
    const id = text(body.name, 'شناسهٔ دستور', { limit: 500 });
    const favorite = flag(body.favorite, 'علاقه‌مندی', true);
    recipeRow(id);
    return store.recipeFavorite(id, favorite);
  },
  'recipe.cooked': (body) => {
    const id = text(body.name, 'شناسهٔ دستور', { limit: 500 });
    store.logAdd(`پختم: ${recipeRow(id).title}`);
    return true;
  },
};

export function operation(value) {
  const body = object(value, 'درخواست');
  const action = text(body.op, 'عملیات');
  if (!Object.hasOwn(operations, action)) throw badInput('عملیات ناشناخته است.');
  try {
    if (action.startsWith('inv.') || action.startsWith('shop.')) ensureCatalogue();
    return operations[action](body) ?? null;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.message.includes('پیدا نشد')) throw new ApiError(404, error.message);
    if (error.message.startsWith('چند قلم')) throw new ApiError(409, error.message);
    if (error.code === 'NEEDS_CATEGORY') throw badInput(error.message);
    throw error;
  }
}
