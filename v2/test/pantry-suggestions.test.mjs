import assert from 'node:assert/strict';
import test from 'node:test';
import * as planner from '../pair/plan.mjs';

const today = '2026-12-21';
const item = (name, props = {}, low = false) => ({ name, props, low });
const stock = (...items) => planner.pantryMatches({ today, inventory: [{ items }] });
const ids = suggestions => suggestions.map(meal => meal.id);

test('stock names alone yield two distinct dinners and a consolidated list with no purchases', () => {
  const available = stock(item('گوجه'), item('Eggs'), item('اسفناج'));
  const options = planner.rankMeals(available);
  assert.deepEqual(ids(options.slice(0, 2)).sort(), ['spinach-eggs', 'tomato-eggs']);
  const ingredients = planner.planRows(options.slice(0, 2), available, 2);
  assert.equal(ingredients.length, 3);
  assert.ok(ingredients.every(row => row.have));
  assert.equal(ingredients.find(row => row.id === 'eggs').need, 8);
  assert.equal(ingredients.find(row => row.id === 'eggs').unit, 'count');
});

test('suggestions favour fewer missing ingredients independent of pack sizes', () => {
  const bare = stock(item('سیب‌زمینی راکلت'), item('پیاز'), item('Mushrooms'));
  const weighed = stock(item('Potatoes', { مقدار: '۵ کیلو' }), item('Onions'), item('قارچ', { مقدار: '1g' }));
  for (const pantry of [bare, weighed]) {
    const ranked = planner.rankMeals(pantry);
    assert.equal(ranked[0].id, 'potato-hash');
    const missing = ranked.map(meal => planner.planRows([meal], pantry, 1).filter(row => !row.have).length);
    assert.deepEqual(missing, [...missing].sort((a,b) => a - b));
  }
});

test('expired and zero stock, seasonings alone and unrelated purchases do not generate suggestions', () => {
  const available = stock(item('Garlic'), item('Towels'), item('Tomatoes', { انقضا: '۲۰۲۶/۱۲/۲۰' }),
    item('Potatoes', { مقدار: '۰ بسته' }), item('Tomato paste'));
  assert.deepEqual(planner.rankMeals(available), []);
  assert.deepEqual(planner.rankMeals(stock()), []);
});

test('use-by dates work even without weights and never promise food for tomorrow that expires today', () => {
  const tonight = stock(item('تخم مرغ'), item('گوجه', { مصرف: today }), item('Spinach'));
  const meals = planner.rankMeals(tonight);
  assert.equal(meals[0].id, 'tomato-eggs');
  assert.equal(planner.rankMeals(tonight, 1)[0].id, 'spinach-eggs');
  assert.equal(planner.planRows([meals[1], meals[0]], tonight, 1).find(row => row.id === 'tomatoes').have, false);
  const both = stock(item('تخم مرغ'), item('Tomatoes', { مصرف: today }), item('گوجه', { مصرف: '2026-12-22' }));
  assert.equal(planner.rankMeals(both, 1)[0].id, 'tomato-eggs');
});

test('unrecorded pantry weights count as present and a low item gets a separate warning', () => {
  const pantry = stock(item('پاستا', {}, true), item('سس پستو'));
  const [meal] = planner.rankMeals(pantry);
  assert.equal(meal.id, 'pesto-pasta');
  const rows = planner.planRows([meal], pantry, 3);
  assert.ok(rows.every(row => row.have));
  assert.equal(rows.find(row => row.id === 'pasta').low, true);
  assert.equal(rows.find(row => row.id === 'pasta').need, 300);
});

test('manual selection can model a pantry in either language with no account or quantities', () => {
  const pantry = planner.selectedStock(['tomatoes', 'eggs']);
  assert.equal(planner.rankMeals(pantry)[0].id, 'tomato-eggs');
  assert.deepEqual(planner.rankMeals(planner.selectedStock([])), []);
  const all = planner.selectedStock(planner.ingredients.map(food => food.id));
  const options = planner.rankMeals(all);
  assert.ok(options.length >= 24);
  assert.equal(new Set(ids(options)).size, options.length);
  for (const meal of options) {
    assert.match(meal.en, /[a-z]/i);
    assert.match(meal.fa, /\p{Script=Arabic}/u);
    assert.ok(planner.planRows([meal], all, 2).every(row => row.have && row.need > 0), meal.id);
    for (const [en, fa] of meal.steps) {
      assert.match(en, /[a-z]/i);
      assert.match(fa, /\p{Script=Arabic}/u);
    }
  }
});
