import assert from 'node:assert/strict';
import test from 'node:test';
import { menuAction, menuCommands, menuKeyboard, menuText, moreKeyboard } from '../worker/telegram-menu.mjs';

const primary = ['finish','add','shopping','stock','meals','more'];
const secondary = ['spending','price','low','finished','recent','receipt','undo'];
// Every button a phone may still be showing from the previous keyboard.
const old = [
  ['receipt','🧾 فیش خرید','🧾 Receipt'], ['add','🎙 صدا و متن','🎙 Voice or list'], ['more','بیشتر','More'], ['add','🎙 ویس یا لیست','🎙 Voice or list'], ['finish','✅ تموم شد','✅ Used it up'],
  ['add','➕ افزودن به خرید','➕ Add to shopping'], ['shopping','🛒 لیست خرید','🛒 Shopping'], ['stock','🥫 موجودی','🥫 Pantry'],
  ['meals','🍽 چی بپزم؟','🍽 Dinner ideas'], ['low','📉 رو به اتمام','📉 Low stock'], ['spending','💳 هزینه‌ها','💳 Spending'],
  ['price','🏷️ قیمت','🏷️ Prices'], ['recent','🆕 تازه‌ها','🆕 Recent'], ['finished','📦 تمام‌شده‌ها','📦 Finished'],
  ['undo','↩️ برگردان','↩️ Undo'],
];

for (const fa of [true, false]) {
  test(`${fa ? 'Persian' : 'English'} keyboard and its More menu reach every action`, () => {
    const markup = menuKeyboard(fa);
    assert.equal(markup.inline_keyboard, undefined);
    assert.equal(markup.is_persistent, true);
    assert.equal(markup.resize_keyboard, true);
    assert.deepEqual(markup.keyboard.map(row => row.length), [2, 2, 2]);
    for (const [i, { text }] of markup.keyboard.flat().entries()) {
      assert.deepEqual(menuAction(text), { action: primary[i], fa });
    }
    const inline = moreKeyboard(fa).inline_keyboard.flat();
    assert.deepEqual(inline.map(b => b.callback_data),
      [...secondary.map(a => 'nav:' + a), fa ? 'nav:en' : 'nav:fa', 'nav:home']);
    for (const { text } of inline.slice(0, secondary.length)) assert.ok(menuAction(text), text);
  });

  test(`${fa ? 'Persian' : 'English'} home text is two short lines and the command menu covers the rest`, () => {
    const text = menuText('menu', fa);
    assert.equal(text.split('\n').length, 2);
    assert.ok(text.length < 130);
    assert.doesNotMatch(text, /\//);
    assert.match(text, /JSON/);
    for (const { command, description } of menuCommands(fa)) {
      assert.match(command, /^[a-z]+$/);
      assert.ok(description);
      assert.ok(menuAction(command), command);
    }
  });
}

test('buttons from the previous keyboard still work', () => {
  for (const [action, persian, english] of old) {
    assert.deepEqual(menuAction(persian), { action, fa: true });
    assert.deepEqual(menuAction(english), { action, fa: false });
  }
});

test('typed shortcuts retain the item name and follow the request language', () => {
  for (const [text, action, fa, query] of [
    ['price milk', 'price', false, 'milk'], ['قیمت شیر', 'price', true, 'شیر'],
    ['stock milk', 'stock', false, 'milk'], ['موجودی شیر', 'stock', true, 'شیر'],
    ['  STOCK   M-Budget Rice  ', 'stock', false, 'M-Budget Rice'],
    ['قيمت  سیب‌زمینی', 'price', true, 'سیب‌زمینی'],
    ['spending 2026-01', 'spending', false, '2026-01'],
    ['هزینه ۲۰۲۶-۰۱', 'spending', true, '2026-01'],
  ]) assert.deepEqual(menuAction(text), { action, fa, query });
  for (const [text, fa] of [[' MENU ', false], ['منو', true], ['راهنما', true], ['English', false], ['فارسی', true]]) {
    assert.deepEqual(menuAction(text), { action: 'menu', fa });
  }
  assert.deepEqual(menuAction('هزینه'), { action: 'spending', fa: true });
  assert.deepEqual(menuAction('فهرست خرید'), { action: 'shopping', fa: true });
  assert.deepEqual(menuAction('shopping list'), { action: 'shopping', fa: false });
});

test('products, finish messages, slash commands and unrelated input pass through untouched', () => {
  for (const text of ['milk', 'شیر', 'شیر تموم', 'out of milk', 'rice noodles', 'low fat milk',
    'pricey milk', '/stock milk', '/start', 'price milk\nstock rice', null, '', {}]) {
    assert.equal(menuAction(text), null);
  }
});
