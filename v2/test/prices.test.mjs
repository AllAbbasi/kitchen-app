import assert from 'node:assert/strict';
import test from 'node:test';
import { priceReport, shoppingReminder } from '../expenses/prices.mjs';

test('comparable net sizes use integer-cent medians and store aliases', () => {
  const data = [
    { date: '2026-12-20', store: 'میگروس', item: 'بادمجان — تازه 250g · میگروس', amountCents: 150 },
    { date: '2026-12-19', store: 'Migros', item: 'بادمجان — تازه 500g · Migros', amountCents: 350 },
    { date: '2026-12-18', store: 'لیدل', item: 'بادمجان — تازه ۲۵۰ گرمی · لیدل', amountCents: 120 },
    { date: '2026-12-17', store: 'لیدل', item: 'بادمجان — تازه ۴۰۰ گرمی · لیدل · ۲', amountCents: 240 },
    { date: '2026-12-16', store: 'ALDI', item: 'بادمجان — دودی ۴۰۰ گرمی', amountCents: 200 },
  ];
  const report = priceReport(data, '2026-12-21');
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].unit, 'kg');
  assert.deepEqual(report.items[0].stores.map(x => [x.store, x.medianCents, x.samples, x.lastDate]), [
    ['Lidl', 480, 1, '2026-12-18'],
    ['Migros', 650, 2, '2026-12-20'],
  ]);
});

test('unmeasured or aggregate amounts never become unit prices', () => {
  const report = priceReport([
    { date: '2026-12-20', store: 'Coop', item: 'سبد خرید', amountCents: 2000 },
    { date: '2026-12-21', store: 'Lidl', item: 'بادام هندی', amountCents: 200 },
    { date: '2026-12-20', store: 'Coop', item: 'بادام هندی', amountCents: 600 },
  ], '2026-12-21');
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].unit, 'line');
  assert.deepEqual(report.items[0].stores.map(x => x.store), ['Lidl', 'Coop']);
});

test('bilingual receipt lines count one matching size and fold store branches into one retailer', () => {
  const data = [
    { date: '2026-11-03', store: 'آلدی سوئیس — Exemple', item: 'فاکتور 3 | Pâtes 500g — پاستا ۵۰۰ گرمی', amountCents: 100 },
    { date: '2026-12-12', store: 'ALDI', item: 'پاستا — ALDI · ۱ کیلوگرم', amountCents: 240 },
    { date: '2026-12-12', store: 'Lidl', item: 'پاستا ۲۵۰ گرم', amountCents: 125 },
    { date: '2026-12-12', store: 'نامشخص', item: 'پاستا ۲۵۰ گرم', amountCents: 75 },
  ];
  const report = priceReport(data, '2026-12-21', 'Pâtes');
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].label, 'پاستا');
  assert.deepEqual(report.items[0].stores, [
    { store: 'ALDI', samples: 2, lastDate: '2026-12-12', lastCents: 240, medianCents: 220 },
    { store: 'Lidl', samples: 1, lastDate: '2026-12-12', lastCents: 500, medianCents: 500 },
  ]);
});

test('unit prices separate mass, volume and recipe variants', () => {
  const labels = ['Milk 50cl', 'شیر ۲۵۰ میلی‌لیتر', 'شیر ۲٫۵ دسی‌لیتر', 'شیر 5dl', 'شیر 1,5 L',
    'شیر 150 g', 'شیر کامل ۱ لیتر', 'شیر یک بطری', 'ادویه — پاپریکای شیرین'];
  const data = labels.map(item => ({ date: '2026-12-01', store: 'Migros', item, amountCents: 150 }));
  const report = priceReport(data, '2026-12-21', 'milk');
  const standard = report.items.find(item => item.unit === 'l' && item.label === 'شیر');
  assert.equal(standard.stores[0].samples, 5);
  assert.equal(standard.stores[0].medianCents, 300);
  assert.ok(report.items.some(item => item.unit === 'kg' && item.label === 'شیر'));
  assert.ok(report.items.some(item => item.unit === 'l' && item.label === 'شیر کامل'));
  assert.equal(report.items.find(item => item.unit === 'line').stores[0].samples, 1);
  assert.equal(report.items.length, 4);
});

test('conflicting measurements, mixed packs, ranges and fractions stay at receipt line amounts', () => {
  const labels = [
    'Pasta 200g — پاستا ۵۰۰ گرمی',
    'پاستا ۲ × ۵۰۰ گرم',
    'پاستا 500g x 2',
    'پاستا ۲ تا ۱۵۰ گرمی',
    'پاستا — بسته ۶ عددی، ۱۴۰ گرمی',
    'پاستا — 200g · ۲',
    'پاستا 1/2 kg',
    'پاستا 1 000g',
    'پاستا 100–200g',
  ];
  const data = labels.map(item => ({ date: '2026-12-01', store: 'Migros', item, amountCents: 450 }));
  const report = priceReport(data, '2026-12-21', 'پاستا');
  assert.equal(report.items.length, labels.length);
  assert.ok(report.items.every(item => item.unit === 'line' && item.stores[0].medianCents === 450));
});

test('when there is no store comparison, repeat observations from one store remain visible', () => {
  const data = [
    { date: '2026-12-01', store: 'Migros', item: 'شکلات 100g', amountCents: 250 },
    { date: '2026-12-02', store: 'میگروس — Exemple', item: 'شکلات ۵۰ گرمی', amountCents: 150 },
    { date: '2026-12-03', store: 'Coop', item: 'Ferrero Rocher 100g', amountCents: 610 },
    { date: '2026-12-03', store: 'Coop', item: 'شکلات 100g', amountCents: -250 },
    { date: '2026-12-30', store: 'Coop', item: 'شکلات 100g', amountCents: 350 },
  ];
  const report = priceReport(data, '2026-12-21');
  assert.equal(report.items.length, 1);
  assert.deepEqual(report.items[0].stores, [
    { store: 'Migros', samples: 2, lastDate: '2026-12-02', lastCents: 3000, medianCents: 2750 },
  ]);
});

function visits(store, item, costs) {
  return costs.map((amountCents, index) => ({ store, item, date: '2026-11-0' + (index + 1), amountCents }));
}

test('a measured reminder uses daily store medians and ignores a one-day promotion or outlier', () => {
  const rows = [
    ...visits('Lidl', 'Milk 500ml', [100, 100, 750]),
    ...visits('میگروس', 'شیر ۱ لیتری', [250, 250, 50]),
    ...Array(8).fill({ date: '2026-11-03', store: 'Migros', item: 'شیر ۱ لیتر', amountCents: 50 }),
    ...visits('Coop', 'Milk 1 L', [125, 125]),
  ];
  const { reminders } = priceReport(rows, '2026-12-21');
  assert.equal(reminders.length, 1);
  const hint = shoppingReminder(reminders, 'Milk');
  assert.equal(hint.unit, 'l');
  assert.deepEqual(hint.lower, { store: 'Lidl', days: 3, medianCents: 200, lastDate: '2026-11-03' });
  assert.deepEqual(hint.higher, { store: 'Migros', days: 3, medianCents: 250, lastDate: '2026-11-03' });
  assert.equal(shoppingReminder(reminders, 'شیر', '250 ml'), hint);
  assert.equal(shoppingReminder(reminders, 'شیر', '1 kg'), null);
  assert.equal(shoppingReminder(reminders, 'شیر نارگیل'), null);
  assert.equal(shoppingReminder(reminders, 'Milk', 'whole'), null);
});

test('reminders stay hidden with too few distinct dates, tiny gaps, irregular prices or unmatched items', () => {
  for (const [left, right, leftName = 'Milk 1 L', rightName = 'Milk 1 L'] of [
    [[250, 250, 250], [250, 250, 125]],
    [[100, 100, 100], [115, 115, 115]],
    [[500, 500, 500], [550, 550, 550]],
    [[100, 100, 250, 250], [220, 220, 220, 220]],
    [[100, 100, 100], [220, 220, 220], 'Milk', 'Milk'],
    [[100, 100, 100], [220, 220, 220], 'Milk 1 L', 'Milk 1 kg'],
    [[100, 100, 100], [220, 220, 220], 'Milk 1 L', 'Milk 1 L · skimmed'],
    [[100, 100, 100], [220, 220, 220], 'Chocolate 1 kg', 'Ferrero Rocher 1 kg'],
  ]) {
    const report = priceReport([...visits('Lidl', leftName, left), ...visits('Migros', rightName, right)], '2026-12-21');
    assert.deepEqual(report.reminders, []);
  }
  const repeats = visits('Lidl', 'Milk 1 L', [100, 100]);
  const report = priceReport([...repeats, ...repeats, ...visits('Coop', 'Milk 1 L', [200, 200, 200])], '2026-12-21');
  assert.deepEqual(report.reminders, []);
});

test('reminders require exact variants and suppress ambiguous unit matches', () => {
  const data = [
    ...visits('Lidl', 'پاستا — Penne · 500 g', [100, 100, 100]),
    ...visits('Coop', 'Pasta — Penne · 1 kg', [240, 250, 260]),
  ];
  const { reminders } = priceReport(data, '2026-12-21');
  assert.equal(shoppingReminder(reminders, 'پاستا', 'Penne').unit, 'kg');
  assert.equal(shoppingReminder(reminders, 'ماکارونی', 'Penne · 250 g').lower.store, 'Lidl');
  assert.equal(shoppingReminder(reminders, 'پاستا'), null);
  assert.equal(shoppingReminder(reminders, 'پاستا', 'Fusilli'), null);
  assert.equal(shoppingReminder([...reminders, { ...reminders[0], unit: 'l' }], 'پاستا', 'Penne'), null);
});
