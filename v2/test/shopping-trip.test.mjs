import assert from 'node:assert/strict';
import test from 'node:test';
import { priceReport, productPrices } from '../expenses/prices.mjs';
import { estimateList, itemStores, planTrip } from '../expenses/shopping-trip.mjs';

const today = '2026-12-26';
const rows = [
  { date: '2026-12-20', store: 'میگروس — Exemple', item: 'شیر کامل ۱ لیتر', amountCents: 190 },
  { date: '2026-12-10', store: 'لیدل', item: 'فاکتور 3 | Lait 2l — شیر ۲ لیتری', amountCents: 280 },
  { date: '2026-12-11', store: 'Lidl', item: 'پاستا', amountCents: 120 },
  { date: '2026-12-12', store: 'دنر', item: 'پاستا', amountCents: 300 },
  { date: '2026-12-12', store: 'نامشخص', item: 'سیر', amountCents: 100 },
  { date: '2026-12-12', store: 'Lidl', item: 'مرغ — تخمینی', amountCents: 9900 },
  { date: '2026-12-12', store: 'Lidl', item: 'مرغ', amountCents: -500 },
  { date: '2027-01-01', store: 'Lidl', item: 'کره', amountCents: 500 },
];
const prices = new Map(productPrices(rows, today).map(product => [product.key, product]));
const item = (id, label, extra = {}) => ({ id, label, priceCents: null, ...extra });

test('one purchase is enough for a rough price, but guesses, refunds and future rows are not', () => {
  assert.deepEqual(new Set(prices.keys()), new Set(['پاستا', 'سیر', 'شیر']));
  assert.deepEqual(prices.get('سیر').stores, []);
  assert.deepEqual(estimateList([item(1, 'شیر'), item(2, 'مرغ'), item(3, 'نان', { priceCents: 250 })], prices),
    { count: 3, known: 2, cents: 485 });
  assert.deepEqual(estimateList([], prices), { count: 0, known: 0, cents: 0 });
});

test('a shop is only called cheaper when both prices have a comparable size', () => {
  const milk = prices.get('شیر');
  assert.equal(milk.unit, 'l');
  assert.deepEqual(milk.stores.map(({ store, unitCents }) => [store, unitCents]), [['Lidl', 140], ['Migros', 190]]);
  assert.deepEqual(milk.best, ['Lidl']);
  assert.deepEqual(prices.get('پاستا').best, []);
});

test('the price report carries products only without a search', () => {
  assert.equal(priceReport(rows, today).products.length, 3);
  assert.deepEqual(priceReport(rows, today, 'شیر').products, []);
});

test('a trip uses few shops and respects our own choice and the shops being visited', () => {
  const items = [item(1, 'شیر'), item(2, 'پاستا'), item(3, 'دفتر')];
  const names = ({ trip, anywhere }) => [trip.map(({ store, items }) => [store, items.map(({ id }) => id)]), anywhere.map(({ id }) => id)];
  assert.deepEqual(names(planTrip(items, prices)), [[['Lidl', [1, 2]]], [3]]);
  assert.deepEqual(names(planTrip(items, prices, { شیر: ['Coop'] })), [[['Coop', [1]], ['Denner', [2]]], [3]]);
  assert.deepEqual(names(planTrip(items, prices, {}, ['Migros'])), [[['Migros', [1]]], [2, 3]]);
  assert.deepEqual(names(planTrip(items, prices, {}, [])), [[], [1, 2, 3]]);
  assert.deepEqual(itemStores(items[0], prices, { شیر: ['Coop'] }).stores, ['Coop']);
});
