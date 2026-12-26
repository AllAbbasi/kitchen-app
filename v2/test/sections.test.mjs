import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { currentSection, inferInventorySection, INVENTORY_SECTIONS, LEGACY_SECTIONS } from '../../lib/categorize.mjs';
import { purchaseIdentity, normalizePurchase } from '../purchases/model.mjs';
import { readKitchen } from '../worker/kitchen.mjs';

test('places familiar products on the shelf a cook would look at', () => {
  for (const [name, section] of [
    ['مرگز', 'گوشت، مرغ و ماهی'], ['ماهی دودی', 'گوشت، مرغ و ماهی'], ['اسفناج', 'میوه و سبزیجات'],
    ['پاستا', 'نان، برنج و پاستا'], ['کنسرو گوجه‌فرنگی', 'کنسرو و نیمه‌آماده'], ['تن ماهی', 'کنسرو و نیمه‌آماده'],
    ['نیوکی', 'کنسرو و نیمه‌آماده'], ['روغن زیتون', 'روغن و ادویه'], ['نمک', 'روغن و ادویه'],
    ['سس سویا', 'سس و چاشنی'], ['رب گوجه‌فرنگی', 'سس و چاشنی'], ['بادام هندی', 'خوراکی'],
    ['چیپس', 'خوراکی'], ['بیسکویت', 'خوراکی'], ['ناشناس', null],
  ]) assert.equal(inferInventorySection(name), section, name);
});

test('every former shelf has a current one', () => {
  for (const title of LEGACY_SECTIONS) {
    assert.ok(INVENTORY_SECTIONS.includes(currentSection(title, 'ناشناس')), title);
    assert.ok(INVENTORY_SECTIONS.includes(currentSection(title)), title);
  }
  assert.equal(currentSection('خشکبار، تنقلات و غلات', 'انبه خشک'), 'خوراکی');
  assert.equal(currentSection('کنسرو، سس و چاشنی‌ها', 'نخود'), 'کنسرو و نیمه‌آماده');
  assert.equal(currentSection('ادویه‌ها', 'سبزی معطر مدیترانه‌ای'), 'روغن و ادویه');
  assert.equal(currentSection('قفسهٔ من', 'نخود'), 'قفسهٔ من');
});

test('a receipt with a former shelf keeps its fingerprint and lands on the current shelf', async () => {
  const receipt = section => ({ date: '2026-12-01', store: 'میگروس', items: [{ name: 'مرگز', amountCents: 500, section }] });
  const old = normalizePurchase(receipt('مواد فریزری'));
  assert.equal(old.items[0].section, 'گوشت، مرغ و ماهی');
  assert.equal(old.sourceItems[0].section, 'مواد فریزری');
  assert.equal(old.previousItems[0].section, 'مواد فریزری');
  assert.equal((await purchaseIdentity(old)).fingerprints.length, 3);
});

test('moves a stored version 1 kitchen to the new shelves once', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../drizzle/0001_kitchen_state.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => ({ first: () => statement.get(...args), run: () => ({ meta: statement.run(...args) }) });
      return { ...bind(), bind };
    },
  };
  const request = { note: '', link: '', priceCents: null, starred: false, inventoryItemId: null, origin: 'manual' };
  sql.prepare('INSERT INTO kitchen_state (id, revision, payload) VALUES (1, 7, ?)').run(JSON.stringify({
    catalogueVersion: 1, inventoryId: 3, shoppingId: 3,
    inventory: [
      { id: 1, name: 'مرگز', section: 'مواد فریزری', props: { جزئیات: 'لیدل ۵۰۰ گرم' } },
      { id: 2, name: 'پسته', section: 'خشکبار، تنقلات و غلات', props: {} },
      { id: 3, name: 'چیز من', section: 'قفسهٔ من', props: {} },
    ],
    shopping: [
      { ...request, id: 1, text: 'مرگز', group: 'گوشت و پروتئین', details: 'لیدل ۵۰۰ گرم' },
      { ...request, id: 2, text: 'شیر', group: 'لبنیات و تخم‌مرغ', details: 'بدون لاکتوز' },
      { ...request, id: 3, text: 'ناشناس', group: null, details: '' },
    ],
    purchased: [{ text: 'پاستا', group: 'خشکبار و غلات', date: '2026-01-01' }],
    depleted: [{ name: 'خیارشور', section: 'کنسرو، سس و چاشنی‌ها', status: 'active', props: { دسته: 'کنسرو، سس و چاشنی‌ها' } }],
    reconciledShopping: [], learned: { inv: { 'چای': 'خشکبار، تنقلات و غلات' }, shop: {} },
  }));
  const { state, revision } = await readKitchen(db);
  assert.equal(revision, 8);
  assert.deepEqual(state.inventory.map(item => item.section), ['گوشت، مرغ و ماهی', 'خوراکی', 'قفسهٔ من']);
  assert.equal(state.inventory[0].props.جزئیات, 'لیدل ۵۰۰ گرم');
  assert.deepEqual(state.shopping.map(({ group, details }) => [group, details]),
    [['گوشت، مرغ و ماهی', ''], ['لبنیات و تخم‌مرغ', 'بدون لاکتوز'], [null, '']]);
  assert.equal(state.purchased[0].group, 'نان، برنج و پاستا');
  assert.equal(state.depleted[0].props.دسته, 'سس و چاشنی');
  assert.equal(state.learned.inv.چای, 'خوراکی');
  assert.equal((await readKitchen(db)).revision, 8);
});
