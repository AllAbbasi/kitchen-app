import { STOCKED_PROP } from './items.mjs';

const isoDate = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(value) ? value.slice(0, 10) : '');

/** A product is as new as its newest pack; rows saved later have larger IDs. */
export function productAge({ packs }) {
  return {
    date: packs.map(pack => isoDate(pack.props[STOCKED_PROP]) || isoDate(pack.purchasedOn)).reduce((a, b) => (b > a ? b : a), ''),
    id: Math.max(...packs.map(pack => pack.id)),
  };
}

/** A copy in alphabetical order of the shown name, or newest first with undated entries last. */
export function sortItems(items, order, { locale, name, age }) {
  const collator = new Intl.Collator(locale);
  return [...items].sort(order === 'name'
    ? (a, b) => collator.compare(name(a), name(b))
    : (a, b) => {
      const [first, second] = [age(a), age(b)];
      return second.date.localeCompare(first.date) || second.id - first.id;
    });
}
