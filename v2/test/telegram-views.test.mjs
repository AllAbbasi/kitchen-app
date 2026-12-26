import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readKitchen } from '../worker/kitchen.mjs';
import { kitchenPage, kitchenReply } from '../worker/telegram-views.mjs';

const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

async function fixture(t, overrides = {}) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of ['0001_kitchen_state', '0002_expenses', '0007_monthly_budgets']) {
    sql.exec(readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), 'utf8'));
  }
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => ({
        first: () => statement.get(...args) ?? null,
        all: () => ({ results: statement.all(...args) }),
      });
      return { ...bind(), bind };
    },
    batch: statements => statements.map(stmt => stmt.all()),
  };
  const { state } = await readKitchen(db);
  Object.assign(state, {
    inventory: [
      { id: 1, section: 'لبنیات و تخم‌مرغ', name: 'شیر', props: { مقدار: '500 ml', 'در حال اتمام': 'بله', stockedOn: yesterday } },
      { id: 2, section: 'مواد متفرقه', name: 'سیب', props: { stockedOn: '2001-01-01' } },
    ],
    shopping: [{ id: 1, text: 'پیاز' }, { id: 2, text: 'Bread', starred: true, group: 'خشکبار و غلات' }],
    depleted: [
      { name: 'Milk', status: 'active', props: {} },
      { name: 'شکر', status: 'active', props: {} },
      { name: 'Rice', status: 'bought', props: {} },
    ],
    ...overrides,
  });
  sql.prepare('INSERT INTO kitchen_state VALUES (1, 1, ?)').run(JSON.stringify(state));
  const add = sql.prepare("INSERT INTO v2_expenses(date, store, category, item, amount_cents) VALUES (?, ?, 'Food', ?, ?)");
  return { db, sql, add, view: (command, query, fa) => kitchenReply(db, command, query, fa) };
}

test('stock search accepts bilingual names and keeps quantities in both languages', async t => {
  const { view } = await fixture(t);
  const english = await view('stock', 'شیر');
  assert.match(english, /Pantry stock/);
  assert.match(english, /Milk.*500 ml/);
  assert.doesNotMatch(english, /Apple|سیب/);
  assert.match(await view('stock', 'milk', true), /موجودی[\s\S]*شیر.*500 ml/);
  assert.match(await view('stock', 'app'), /Apples/);
  assert.match(await view('stock', 'unknown', true), /پیدا نشد/);
});

test('low, recent and finished views exclude unrelated, old and replenished lots', async t => {
  const { view } = await fixture(t);
  assert.match(await view('low'), /Running low[\s\S]*Milk/);
  assert.doesNotMatch(await view('low'), /Apple/);
  assert.match(await view('low', '', true), /اتمام[\s\S]*شیر/);
  const recent = await view('recent');
  assert.match(recent, /Milk/);
  assert.ok(recent.includes(yesterday));
  assert.doesNotMatch(recent, /Apple/);
  const finished = await view('finished', '', true);
  assert.match(finished, /شکر/);
  assert.doesNotMatch(finished, /شیر|Milk|Rice|برنج/);
});

test('shopping combines groups, puts starred items first and translates labels', async t => {
  const { view } = await fixture(t);
  assert.match(await view('shopping'), /★ Bread[\s\S]*Onions/);
  assert.match(await view('shopping', '', true), /لیست خرید[\s\S]*★ نان[\s\S]*پیاز/);
});

test('shopping shows the whole basket subtotal and unknown count on every page', async t => {
  const { db, add } = await fixture(t, {
    shopping: [
      { id: 1, text: 'Bread', priceCents: 235, starred: true },
      ...Array.from({ length: 19 }, (_, i) => ({ id: i + 2, text: 'unknown' + i })),
      { id: 21, text: 'Milk', details: '1000 ml', group: 'لبنیات و تخم‌مرغ' },
    ],
  });
  for (const cents of [180, 190, 200]) add.run(yesterday, 'Migros', 'شیر', cents);
  for (const page of [0, 1]) {
    const en = await kitchenReply(db, 'shopping', '', false, page);
    assert.match(en, /About CHF\s*4\.25 for 2 of 21 items/);
    const fa = await kitchenReply(db, 'shopping', '', true, page);
    assert.match(fa, /حدود ۴٫۲۵ فرانک برای ۲ تا از ۲۱ قلم/);
  }
});

test('shopping distinguishes an unpriced list from a fully priced list and an empty list', async t => {
  const unpriced = await fixture(t);
  assert.doesNotMatch(await unpriced.view('shopping'), /CHF|About/);
  const full = await fixture(t, { shopping: [{ id: 1, text: 'Bread', priceCents: 120 }] });
  assert.match(await full.view('shopping'), /About CHF\s*1\.20\n/);
  assert.match(await full.view('shopping', '', true), /حدود ۱٫۲۰ فرانک\n/);
  const empty = await fixture(t, { shopping: [] });
  assert.doesNotMatch(await empty.view('shopping'), /CHF|About/);
});

test('large lists fit one message and show how to narrow stock results', async t => {
  const inventory = Array.from({ length: 32 }, (_, id) => ({
    id: id + 1, name: 'b'.repeat(200), section: 'مواد متفرقه', props: { مقدار: 'q'.repeat(400) },
  }));
  const { view } = await fixture(t, { inventory });
  for (const fa of [false, true]) {
    const result = await view('stock', '', fa);
    assert.ok(result.length <= 3900);
    assert.match(result, fa ? /۳۲[\s\S]*موجودی شیر/ : /32[\s\S]*stock milk/);
  }
});

test('all 87 items can be read once across stock and shopping pages in either language', async t => {
  const names = Array.from({ length: 87 }, (_, index) => 'lot' + (index + 1));
  const { db } = await fixture(t, {
    inventory: names.map((name, index) => ({ id: index + 1, name, section: 'مواد متفرقه', props: {} })),
    shopping: names.map((text, index) => ({ id: index + 1, text })),
  });
  for (const [command, fa] of [['stock', false], ['shopping', true]]) {
    const shown = [];
    for (let page = 0; page < 5; page++) {
      const result = await kitchenPage(db, command, '', fa, page);
      assert.equal(result.hasNext, page < 4);
      assert.match(result.text, fa ? /صفحه/ : /Page/);
      shown.push(...result.text.match(/lot\d+/g));
    }
    assert.deepEqual(shown, names);
    assert.match(await kitchenReply(db, command, '', fa, 4), /lot87/);
  }
  assert.equal(await kitchenPage(db, 'invalid'), null);
});

test('spending deducts refunds, isolates the selected month and labels both budget outcomes', async t => {
  const { sql, add, view } = await fixture(t);
  add.run('2026-01-31', 'Denner', 'Milk', 485);
  add.run('2026-01-31', 'Denner', 'Refund', -105);
  add.run('2026-02-01', 'Lidl', 'Pasta', 845);
  sql.exec("INSERT INTO monthly_budgets VALUES ('2026-01', 500), ('2026-02', 750)");
  const jan = await view('spending', '2026-01');
  assert.match(jan, /CHF\s*3\.80/);
  assert.match(jan, /Remaining.*1\.20/);
  assert.match(jan, /2 transactions/);
  const feb = await view('spending', '۲۰۲۶-۰۲', true);
  assert.match(feb, /۸٫۴۵ فرانک/);
  assert.match(feb, /بودجه.*۰٫۹۵ فرانک/);
});

test('recorded prices show the median, unit, sample count and date, with no inferred unit for unsized items', async t => {
  const { add, view } = await fixture(t);
  add.run(yesterday, 'Lidl', 'شیر 500ml', 90);
  add.run(yesterday, 'Lidl', 'Milk 1 L', 200);
  add.run(yesterday, 'Coop', 'Milk', 250);
  const prices = await view('price', 'milk');
  assert.match(prices, /Milk/);
  assert.match(prices, /Lidl.*1\.90.*litre.*2 purchases/);
  assert.ok(prices.includes(yesterday));
  assert.match(prices, /Coop.*2\.50.*line/);
  assert.match(await view('price', 'شیر', true), /شیر[\s\S]*۱٫۹۰ فرانک.*لیتر/);
  assert.match(await view('price', 'coffee'), /No recorded prices/);
});

test('usage hints are localized and unknown commands fall through without a database read', async () => {
  assert.equal(await kitchenReply(null, 'invalid'), null);
  for (const fa of [false, true]) {
    const price = await kitchenReply(null, 'price', '', fa);
    assert.match(price, fa ? /قیمت شیر/ : /price milk/);
    const month = await kitchenReply(null, 'spending', '2026-13', fa);
    assert.match(month, fa ? /هزینه/ : /spending/);
    assert.doesNotMatch(price + month, /\/[a-z]+/u);
  }
});
