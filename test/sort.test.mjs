import assert from 'node:assert/strict';
import test from 'node:test';
import { inventoryText } from '../catalogue/pantry-list.mjs';
import { productAge, sortItems } from '../catalogue/sort.mjs';

const pack = (id, stockedOn, purchasedOn = null) => ({ id, purchasedOn, props: stockedOn ? { stockedOn } : {} });
const product = (name, ...packs) => ({ name, packs });
const by = { locale: 'fa-IR', name: item => item.name, age: productAge };
const names = list => list.map(item => item.name);

test('newest first uses the latest pack, then the later row; undated items come last', () => {
  const list = [
    product('برنج', pack(1, '2026-01-02')),
    product('شیر', pack(2, '2026-01-01'), pack(9, null, '2026-03-01')),
    product('نمک', pack(3, null, 'پارسال')),
    product('ماست', pack(4, '2026-01-02')),
    product('چای', pack(5)),
  ];
  assert.deepEqual(names(sortItems(list, 'recent', by)), ['شیر', 'ماست', 'برنج', 'چای', 'نمک']);
  assert.deepEqual(names(list), ['برنج', 'شیر', 'نمک', 'ماست', 'چای']);
});

test('alphabetical order follows the Persian alphabet', () => {
  const list = ['گردو', 'ژله', 'کره', 'پنیر', 'تخم‌مرغ', 'بادام', 'چای'].map((name, id) => product(name, pack(id)));
  assert.deepEqual(names(sortItems(list, 'name', by)), ['بادام', 'پنیر', 'تخم‌مرغ', 'چای', 'ژله', 'کره', 'گردو']);
});

test('the copied pantry list can follow the order on screen', () => {
  const inventory = [{ title: 'لبنیات و تخم‌مرغ', items: [
    { id: 1, name: 'کره', props: {}, purchasedOn: null }, { id: 2, name: 'پنیر', props: {}, purchasedOn: null },
  ] }];
  const arrange = products => sortItems(products, 'name', by);
  assert.equal(inventoryText(inventory, { arrange }), 'لبنیات و تخم‌مرغ:\n- پنیر\n- کره');
});
