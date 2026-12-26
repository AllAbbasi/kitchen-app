import { productKey } from '../catalogue/items.mjs';

/** Where a request can be bought: our own choice first, then cheaper shops, then past ones. */
export function itemStores(item, products, choices = {}) {
  const key = productKey(item.label || item.text);
  const product = products.get(key);
  const chosen = choices[key] ?? [];
  const best = product?.best ?? [];
  const stores = chosen.length ? chosen : best.length ? best : product?.stores.map(({ store }) => store) ?? [];
  return { key, product, chosen, best, stores };
}

/** A rough total. Unknown products are counted, never guessed. */
export function estimateList(items, products) {
  const prices = items.map(item => item.priceCents ?? products.get(productKey(item.label || item.text))?.cents ?? null);
  const known = prices.filter(cents => cents !== null);
  return { count: items.length, known: known.length, cents: known.reduce((sum, cents) => sum + cents, 0) };
}

/**
 * Splits the list between as few shops as possible. Each item only goes to a
 * shop that suits it. "allowed" limits the trip to the shops being visited.
 */
export function planTrip(items, products, choices = {}, allowed = null) {
  let left = items.map(item => {
    const { product, stores } = itemStores(item, products, choices);
    const visited = allowed ? stores.filter(store => allowed.includes(store)) : stores;
    // Past prices still help when the best shop is not on the way.
    const fallback = allowed && !visited.length
      ? product?.stores.map(({ store }) => store).filter(store => allowed.includes(store)).slice(0, 1) ?? [] : [];
    return { item, stores: visited.length ? visited : fallback };
  });
  const trip = [];
  for (;;) {
    const counts = new Map();
    for (const { stores } of left) for (const store of stores) counts.set(store, (counts.get(store) ?? 0) + 1);
    const [next] = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (!next) break;
    const [store] = next;
    trip.push({ store, items: left.filter(({ stores }) => stores.includes(store)).map(({ item }) => item) });
    left = left.filter(({ stores }) => !stores.includes(store));
  }
  return { trip, anywhere: left.map(({ item }) => item) };
}
