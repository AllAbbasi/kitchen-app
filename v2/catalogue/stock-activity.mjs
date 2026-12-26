import { productKey, STOCKED_PROP } from './items.mjs';

const dayMs = 86_400_000;

// Older archives can still have an active entry after a different pack was stocked.
export function finishedItems({ inventory, depleted }) {
  const stocked = new Set(inventory.flatMap(section => section.items.map(item => productKey(item.name))));
  return depleted.active.filter(item => !stocked.has(productKey(item.name)));
}

export function recentlyStocked(inventory, today) {
  const start = new Date(Date.parse(today + 'T00:00:00Z') - 29 * dayMs).toISOString().slice(0, 10);
  return inventory.flatMap(({ title, items }) => items.flatMap(item => {
    const date = item.props[STOCKED_PROP] || item.purchasedOn;
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(date) && date >= start && date <= today
      ? [{ item, section: title, date }] : [];
  })).sort((a, b) => b.date.localeCompare(a.date) || b.item.id - a.item.id);
}
