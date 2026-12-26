import assert from 'node:assert/strict';
import test from 'node:test';
import { productKey } from '../catalogue/items.mjs';
import { menu } from '../pair/menu.mjs';
import { bestPair, extrasFor, featured, pantryMatches, splitPack, stockFor } from '../pair/plan.mjs';

const today = '2026-12-21';
const lot = (name, quantity, props = {}, low = false) => ({ name, props: { مقدار: quantity, ...props }, low });
const pantry = (...items) => pantryMatches({ today, inventory: [{ items }] });
const [mushrooms, spinach, chickpeas, potatoes] = menu;
const [pasta, toast, wraps, noodles] = mushrooms.dishes;
const extra = (rows, id) => rows.find(row => row.id === id);

test('every starter has four distinct bilingual recipes and consistent ingredient identities', () => {
  assert.deepEqual(menu.map(entry => entry.id), ['mushrooms', 'spinach', 'chickpeas', 'potatoes', 'tomatoes', 'carrots']);
  const ids = new Set(), labels = new Map();
  for (const entry of menu) {
    assert.equal(entry.dishes.length, 4);
    assert.equal(entry.unit, 'g');
    for (const dish of entry.dishes) {
      assert.ok(!ids.has(dish.id));
      ids.add(dish.id);
      assert.ok(dish.minutes > 0 && dish.min > 0 && dish.min < dish.ideal && dish.ideal < dish.max);
      assert.equal(dish.steps.length, 3);
      for (const [en, fa] of [[entry.en, entry.fa], [dish.en, dish.fa], ...dish.steps]) {
        assert.match(en, /[a-z]/i);
        assert.match(fa, /\p{Script=Arabic}/u);
      }
      for (const [id, en, fa, grams] of dish.extras) {
        assert.ok(Number.isInteger(grams) && grams > 0);
        if (labels.has(id)) assert.deepEqual(labels.get(id), [en, fa]);
        labels.set(id, [en, fa]);
        assert.notEqual(id, entry.id);
      }
      for (const language of [1, 2]) {
        const stock = pantry(...dish.extras.map(row => lot(row[language], row[3] * 2 + ' g')));
        const shopping = extrasFor([dish], 2, stock);
        assert.ok(shopping.every(row => !row.missing && !row.check), dish.id);
      }
    }
  }
});

test('two people can use each standard pack at ideal portions, even with unrelated stock', () => {
  for (const entry of menu) {
    const [a, b] = entry.dishes;
    const { first, second, left, short } = splitPack(a, b, entry.pack, 2);
    assert.deepEqual([first, second, left, short], [2 * a.ideal, 2 * b.ideal, 0, 0]);
    for (const stock of [pantryMatches(), pantry(lot(entry.en, entry.pack + ' g'))]) {
      assert.deepEqual(bestPair(entry, entry.pack, 2, stock), [0, 1]);
    }
  }
  assert.deepEqual(splitPack(pasta, toast, 250, 2), { first: 150, second: 100, min: 60, max: 200, short: 0, left: 0 });
});

test('splitting conserves grams, respects both recipes and clamps manual adjustments at all serving sizes', () => {
  for (const entry of menu) for (const a of entry.dishes) for (const b of entry.dishes) {
    if (a === b) continue;
    for (let people = 1; people <= 12; people++) {
      const min = people * (a.min + b.min), max = people * (a.max + b.max);
      for (const grams of [1, min - 1, min, entry.pack, 333, max, max + 1, 100000]) {
        for (const preferred of [undefined, -1, 100001]) {
          const s = splitPack(a, b, grams, people, preferred);
          assert.ok(Number.isInteger(s.first) && Number.isInteger(s.second));
          assert.equal(s.first + s.second + s.left, grams + s.short);
          assert.equal(s.short, Math.max(0, min - grams));
          assert.equal(s.left, Math.max(0, grams - max));
          assert.ok(s.first >= a.min * people && s.first <= a.max * people);
          assert.ok(s.second >= b.min * people && s.second <= b.max * people);
          if (preferred !== undefined) assert.equal(s.first, preferred < 0 ? s.min : s.max);
        }
      }
    }
  }
  for (const [grams, people] of [[0, 1], [1.5, 1], [100001, 1], [5, 0], [5, 13], [5, NaN]]) {
    assert.throws(() => splitPack(pasta, toast, grams, people), RangeError);
  }
});

test('fresh measured lots combine by actual weight and earliest valid date across languages', () => {
  const stock = pantry(
    lot('Potatoes', '۰٫۵ کیلوگرم'), lot('سیب زمینی', '۲۵۰ گرم', { انقضا: '2026-12-24' }),
    lot('Spinach', '200 g', { مصرف: '2026-12-23' }),
    lot('قارچ', '١٠٠ g', { مصرف: today }), lot('Champignons', '0,15 kg', { انقضا: '2026-12-29' }),
    lot('قارچ', '500 g', { مصرف: '2026-12-20' }), lot('سبزی', '200 g'),
    lot('Carrots', '0 kg'), lot('Chickpeas', '۰ قوطی'),
    lot('Tomatoes', '1 kg', { مصرف: '2026-12-28', انقضا: '2026-12-20' }),
  );
  assert.deepEqual(featured(stock), [mushrooms, spinach, potatoes]);
  assert.equal(stockFor(stock, potatoes).grams, 750);
  assert.deepEqual(stockFor(stock, mushrooms), { grams: 250, todayOnly: 100, uncertain: false, due: today });
});

test('partial, unmeasured, low and ambiguous items cannot silently cover a shopping requirement', () => {
  const stock = pantry(lot('Garlic', '1 g'), lot('Parsley', '100 g'), lot('Feta', '200 g'),
    lot('Crusty bread', '1 pack', { جزئیات: '500g' }), lot('Dried thyme', '50 g', {}, true),
    lot('Lemon juice', '100 ml'), lot('نخود', '240 g'));
  const rows = extrasFor([pasta, toast], 2, stock);
  assert.equal(extra(rows, 'garlic').missing, 7);
  for (const id of ['parsley', 'feta', 'bread', 'thyme', 'lemon']) {
    const row = extra(rows, id);
    assert.equal(row.missing, row.need);
    assert.ok(row.check);
  }
  assert.equal(stockFor(stock, chickpeas).grams, 0);
  assert.equal(stockFor(stock, chickpeas).uncertain, true);
  const drained = pantry(lot(chickpeas.fa, '150g'), lot(chickpeas.en, '90g'));
  assert.equal(stockFor(drained, chickpeas).grams, 240);
});

test('rice is distinct from rice noodles in both the catalogue and the shopping list', () => {
  assert.equal(productKey('Rice noodles 500g'), productKey('نودل برنجی'));
  assert.notEqual(productKey('Rice noodles'), productKey('Rice'));
  assert.equal(extra(extrasFor([noodles], 2, pantry(lot('Rice', '500g'))), 'riceNoodles').missing, 160);
  assert.equal(extra(extrasFor([noodles], 2, pantry(lot('Rice noodles', '500g'))), 'riceNoodles').missing, 0);
});

test('shared items are pooled once and only tonight can use lots dated today', () => {
  const stock = pantry(lot('Lemon juice', '25g', { مصرف: today }), lot('Lemon juice', '4g'));
  const rows = extrasFor([pasta, toast], 2, stock);
  assert.equal(rows.filter(row => row.id === 'lemon').length, 1);
  assert.equal(extra(rows, 'lemon').need, 30);
  assert.equal(extra(rows, 'lemon').missing, 6);
  assert.equal(extra(extrasFor([toast, pasta], 2, stock), 'lemon').missing, 16);
  assert.deepEqual(extrasFor([pasta, toast], 2, stock), rows);
  const second = { extras: [['moreGarlic', 'Garlic', 'سیر', 5]] };
  const shared = extrasFor([pasta, second], 2, pantry(lot('Garlic', '12g')));
  assert.equal(extra(shared, 'garlic').missing, 0);
  assert.equal(extra(shared, 'moreGarlic').missing, 6);
});

test('bestPair minimises pack shortage and surplus before pantry fit, then can reorder expiring extras', () => {
  const full = pantry(...[wraps, noodles].flatMap(dish => dish.extras.map(([, , fa, grams]) => lot(fa, grams * 2 + 'g'))));
  assert.deepEqual(bestPair(mushrooms, 250, 2, full), [2, 3]);
  assert.deepEqual(bestPair(mushrooms, 60, 4, full), [1, 3]);
  assert.deepEqual(bestPair(mushrooms, 1000, 2, full), [0, 3]);
  assert.deepEqual(bestPair(mushrooms, 250, 2, pantry(lot('Crusty bread', '220g', { مصرف: today }))), [1, 0]);
  assert.deepEqual(bestPair(mushrooms, 250, 2, pantry(lot('Crusty bread', '1g'))), [0, 1]);
});
