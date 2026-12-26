import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { identifyProduct, productKey } from '../catalogue/items.mjs';
import { englishNames } from '../catalogue/names.mjs';
import { productPicture } from '../catalogue/pictures.mjs';
import { productPictures } from '../worker/pictures.mjs';

test('the picture follows the whole product, not a shorter word inside it', () => {
  for (const [name, picture] of [
    ['سیب', '🍎'], ['سیب‌زمینی', '🥔'], ['سیب‌زمینی شیرین', '🍠'], ['شیر', '🥛'], ['شیر نارگیل', '🥥'], ['کره', '🧈'],
    ['کره بادام‌زمینی', '🥜'], ['نان باگت', '🥖'], ['روغن زیتون', '🫒'], ['پودر سیر', '🧄'], ['آب‌لیمو', '🍋'], ['تخم‌مرغ', '🥚'],
    ['تخم گشنیز', '🌿'], ['كره', '🧈'],
  ]) assert.equal(productPicture(name), picture, name);
});

test('every known product has its own picture and unknown ones use their shelf', () => {
  for (const name of englishNames.keys()) assert.notEqual(productPicture(name), '🧺', name);
  assert.equal(productPicture('چیز ناشناس', 'لبنیات و تخم‌مرغ'), '🥛');
  assert.equal(productPicture('چیز ناشناس'), '🧺');
});

test('the model chooses once per name, and only a single emoji is accepted', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../drizzle/0018_item_pictures.sql', import.meta.url), 'utf8'));
  const statement = (query, args = []) => ({
    bind: (...values) => statement(query, values),
    all: async () => ({ results: sql.prepare(query).all(...args) }),
    now: () => sql.prepare(query).run(...args),
  });
  const asked = [];
  const env = {
    DB: { prepare: query => statement(query), batch: async list => list.map(item => item.now()) },
    AI: { run: async (_model, { messages }) => {
      const names = JSON.parse(messages[1].content);
      asked.push(...names);
      return { response: JSON.stringify(names.map((name, i) => ({ i, emoji: name === 'بد' ? 'not an emoji' : '🧀' }))) };
    } },
  };
  assert.deepEqual(await productPictures(env, { names: ['پنیر پکورینو', 'بد'] }), { 'پنیر پکورینو': '🧀' });
  assert.deepEqual(await productPictures(env, { names: ['پنیر پكورينو'] }), { 'پنیر پكورينو': '🧀' });
  assert.deepEqual(asked, ['پنیر پکورینو', 'بد']);
  env.AI.run = async () => { throw new Error('quota'); };
  assert.deepEqual(await productPictures(env, { names: ['تازه', 'پنیر پکورینو'] }), { 'پنیر پکورینو': '🧀' });
  await assert.rejects(productPictures(env, { names: 'پنیر' }), /معتبر/);
});

test('kinds of cheese stay apart and pasta shapes are one product', () => {
  assert.equal(productKey('پارمزان'), productKey('پنیر پارمسان'));
  assert.notEqual(productKey('پنیر پارمسان'), productKey('پنیر پکورینو'));
  assert.notEqual(productKey('پکورینو'), productKey('پنیر'));
  for (const name of ['اسپاگتی', 'پنه', 'فوزیلی', 'ماکارونی', 'Spaghetti']) assert.equal(productKey(name), productKey('پاستا'), name);
  assert.equal(identifyProduct('پنه').details, 'پنه');
});
