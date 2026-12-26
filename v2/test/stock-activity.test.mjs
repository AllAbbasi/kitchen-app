import assert from 'node:assert/strict';
import test from 'node:test';
import { finishedItems } from '../catalogue/stock-activity.mjs';

test('finished products exclude all active lots across sections, including aliases and low stock', () => {
  const state = {
    inventory: [
      { items: [{ name: 'سیب زمینی راکلت', low: true }, { name: 'گوجه‌فرنگی' }] },
      { items: [{ name: 'Pâtes 500g' }] },
    ],
    depleted: {
      active: [{ name: 'سیب‌زمینی' }, { name: 'ماکارونی' }, { name: 'گوجه خشک' }, { name: 'ماست' }],
      bought: [{ name: 'شیر' }],
    },
  };
  const original = structuredClone(state);
  const finished = finishedItems(state);
  assert.deepEqual(finished, [{ name: 'گوجه خشک' }, { name: 'ماست' }]);
  finished.reverse();
  assert.deepEqual(state, original);
});

test('a product stays off the finished list until the last pack is gone', () => {
  const state = {
    inventory: [{ items: [{ name: 'شیر' }, { name: 'Milk' }] }],
    depleted: { active: [{ name: 'شیر' }], bought: [] },
  };
  assert.deepEqual(finishedItems(state), []);
  state.inventory[0].items.pop();
  assert.deepEqual(finishedItems(state), []);
  state.inventory[0].items.pop();
  assert.deepEqual(finishedItems(state), state.depleted.active);
});
