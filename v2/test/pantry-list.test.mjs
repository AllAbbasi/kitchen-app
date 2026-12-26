import assert from 'node:assert/strict';
import test from 'node:test';
import { groupProducts, inventoryText } from '../catalogue/pantry-list.mjs';

const pack = (id, name, مقدار, low = false) => ({ id, name, low, props: { مقدار } });

test('folds every pack of a product into one entry, across spellings', () => {
  const products = groupProducts([pack(1, 'پاستا', '۵۰۰ گرم'), pack(2, 'برنج'), pack(3, 'pasta', '۱ بسته', true)]);
  assert.deepEqual(products.map(({ name, packs, low }) => [name, packs.map(({ id }) => id), low]),
    [['پاستا', [1, 3], true], ['برنج', [2], false]]);
});

test('copies the whole pantry by shelf, with amounts and a line before non-food', () => {
  assert.equal(inventoryText([
    { title: 'گوشت، مرغ و ماهی', items: [] },
    { title: 'نان، برنج و پاستا', items: [pack(1, 'پاستا', '۵۰۰ گرم'), pack(2, 'برنج'), pack(3, 'پاستا', '۱ بسته')] },
    { title: 'خانه و نظافت', items: [pack(4, 'اسکاچ'), pack(5, 'برنج')] },
  ], { title: 'موجودی خونه' }), [
    'موجودی خونه', 'نان، برنج و پاستا:\n- پاستا (۵۰۰ گرم + ۱ بسته)\n- برنج', '- - - - - - - - - -', 'خانه و نظافت:\n- اسکاچ',
  ].join('\n\n'));
  assert.equal(inventoryText([], {}), '');
});

test('only the chosen shelves are copied, without moving a product to another shelf', () => {
  const inventory = [
    { title: 'لبنیات', items: [{ name: 'شیر', props: {} }] },
    { title: 'یخچال', items: [{ name: 'شیر', props: {} }, { name: 'کاهو', props: {} }] },
  ];
  assert.equal(inventoryText(inventory, { only: new Set(['یخچال']) }).includes('شیر'), false);
  assert.match(inventoryText(inventory, { only: new Set(['یخچال']) }), /کاهو/);
  assert.equal(inventoryText(inventory, { only: new Set() }), '');
});
