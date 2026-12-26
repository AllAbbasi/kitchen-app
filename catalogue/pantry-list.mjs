import { FOOD_SECTIONS } from '../lib/categorize.mjs';
import { productKey } from './items.mjs';

const separator = '- - - - - - - - - -';

/** Fold the packs of each product into one entry, in their original order. */
export function groupProducts(items) {
  const products = new Map();
  for (const item of items) {
    const key = productKey(item.name) || item.name;
    const product = products.get(key);
    if (product) product.packs.push(item);
    else products.set(key, { key, name: item.name, packs: [item] });
  }
  return [...products.values()].map(product => ({ ...product, low: product.packs.some(pack => pack.low) }));
}

/** Products by shelf. A product with packs on two shelves stays on the first. */
export function groupShelves(inventory) {
  const products = groupProducts(inventory.flatMap(({ title, items }) => items.map(item => ({ ...item, section: title }))))
    .map(product => ({ ...product, section: product.packs[0].section }));
  return inventory.map(({ title }) => ({ title, products: products.filter(product => product.section === title) }));
}

/** Amounts on hand, such as «۵۰۰ گرم + ۱ بسته». */
export function packQuantities(packs) {
  return packs.map(pack => String(pack.props.مقدار ?? '').trim()).filter(Boolean).join(' + ');
}

export const isFoodSection = title => FOOD_SECTIONS.includes(title);

/** Plain text of everything at home, ready to paste into a message. */
export function inventoryText(inventory, { title = '', section = value => value, product = value => value, bullet = '- ', only, arrange = products => products } = {}) {
  const block = ({ title: name, products }) => [section(name) + ':', ...arrange(products).map(({ name: item, packs }) => {
    const amount = packQuantities(packs);
    return bullet + product(item) + (amount ? ` (${amount})` : '');
  })].join('\n');
  // Shelves are chosen after grouping, so a product never moves to another shelf by being filtered.
  const stocked = groupShelves(inventory).filter(({ title: name, products }) => products.length && (!only || only.has(name)));
  const food = stocked.filter(entry => isFoodSection(entry.title)).map(block);
  const home = stocked.filter(entry => !isFoodSection(entry.title)).map(block);
  return [title, ...food, food.length && home.length ? separator : '', ...home].filter(Boolean).join('\n\n');
}
