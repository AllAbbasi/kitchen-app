import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readKitchen } from '../worker/kitchen.mjs';
import { mealReply } from '../worker/telegram-meals.mjs';

const dish = (name, ingredients, time = 30) =>
  ({ id: 'r/' + name, name, kind: 'recipe', category: 'غذای اصلی', time, ingredients });
const recipes = [
  dish('اسپاگتی', ['*پاستا', 'رب گوجه‌فرنگی']),
  dish('املت', ['*تخم‌مرغ', '*گوجه‌فرنگی'], 15),
  dish('خورش بادمجان', ['*بادمجان', '*گوشت خورشتی'], 120),
  ...Array.from({ length: 5 }, (_, index) => dish('پاستا ' + (index + 1), ['*پاستا', 'سیر', 'پیاز', 'خامه', 'قارچ'])),
];
const catalogue = {
  index: async () => recipes,
  detail: async id => ({ ingredients: ['مواد ' + id], steps: [{ text: 'بپز' }, { text: 'x '.repeat(4000) }] }),
};

async function kitchen(t, names) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../drizzle/0001_kitchen_state.sql', import.meta.url), 'utf8'));
  const db = { prepare: query => ({ first: () => sql.prepare(query).get() }) };
  const { state } = await readKitchen(db);
  state.inventory = names.map((name, index) => ({ name, id: index + 1, props: {}, section: 'مواد متفرقه' }));
  sql.prepare('INSERT INTO kitchen_state VALUES (1,1,?)').run(JSON.stringify(state));
  return { db, clear: () => sql.exec('DELETE FROM kitchen_state') };
}
const buttons = reply => reply.reply_markup.inline_keyboard.flat();
const press = (reply, pattern) => {
  const button = buttons(reply).find(({ text }) => pattern.test(text));
  assert.ok(button, `Missing button for ${pattern}`);
  return button.callback_data;
};

test('dishes are ranked by what is at home, five to a page', async t => {
  const { db } = await kitchen(t, ['پاستا', 'رب گوجه‌فرنگی']);
  const first = await mealReply(db, true, catalogue);
  assert.match(first.text, /۱\. اسپاگتی · ۳۰ دقیقه\n✅ همهٔ مواد موجود است/);
  assert.match(first.text, /کسری: .* و ۱ قلم دیگر/);
  assert.doesNotMatch(first.text, /املت|خورش/);
  const second = await mealReply(db, true, catalogue, press(first, /بعدی/));
  assert.match(second.text, /۶\. /);
  assert.equal((await mealReply(db, true, catalogue, press(second, /قبلی/))).text, first.text);
  for (const reply of [first, second]) for (const button of buttons(reply)) assert.ok(Buffer.byteLength(button.callback_data) <= 64);
});

test('a dish opens with its recipe, fits one message and offers what is missing', async t => {
  const { db } = await kitchen(t, ['تخم‌مرغ']);
  const list = await mealReply(db, true, catalogue);
  const open = press(list, /املت/);
  const recipe = await mealReply(db, true, catalogue, open);
  assert.match(recipe.text, /املت · ۱۵ دقیقه\nکسری: گوجه‌فرنگی/);
  assert.match(recipe.text, /۱\. بپز/);
  assert.ok(recipe.text.length < 4096);
  assert.deepEqual(await mealReply(db, true, catalogue, press(recipe, /به خرید/)), { buy: ['گوجه‌فرنگی'] });
  assert.equal((await mealReply(db, true, catalogue, press(recipe, /غذاهای دیگر/))).text, list.text);
});

test('buttons from the older dinner message open the list, and an empty pantry says so', async t => {
  const { db, clear } = await kitchen(t, ['پاستا']);
  const list = await mealReply(db, true, catalogue);
  assert.deepEqual(await mealReply(db, true, catalogue, 'meal:pasta:eggs:1:2'), list);
  clear();
  const empty = await mealReply(db, true, catalogue, press(list, /اسپاگتی/));
  assert.match(empty.text, /پیدا نشد/);
  assert.equal(empty.reply_markup, undefined);
});
