import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { operationBody, prepareReceipts } from '../purchases/input.mjs';
import { normalizePurchase, purchaseSections } from '../purchases/model.mjs';
import { importPurchase } from '../purchases/worker.mjs';
import { applyPurchaseToKitchen, readKitchen } from '../worker/kitchen.mjs';

const tomatoReceipt = {
  فروشگاه: 'Migros', تاریخ: '۱۱.۱۲.۲۰۲۶', مجموع: '۱٫۶۵',
  کالاها: [{ نام_کلی: 'گوجه خشک', نام_جزئی: 'در روغن', برند: 'M-Budget', مقدار: '۱۶۰ گرم', قیمت: '١,٦٥' }],
};
const equivalentReceipt = {
  store: 'Migros', date: '2026-12-11', totalCents: 165,
  items: [{ name: 'گوجه خشک', details: 'در روغن', brand: 'M-Budget', quantity: '۱۶۰ گرم', amount: 1.65 }],
};

test('Persian receipts and English JSON survive preview and server validation identically', () => {
  const batch = prepareReceipts([tomatoReceipt, { ...equivalentReceipt, date: null }], purchaseSections, true);
  assert.equal(batch[0].date, '2026-12-11');
  assert.equal(batch[0].totalCents, 165);
  assert.equal(batch[1].date, '');
  assert.throws(() => prepareReceipts(batch, purchaseSections), { status: 400, message: /^فیش ۲/ });
  batch[1].date = '11/12/2026';
  const [first, second] = prepareReceipts(batch, purchaseSections);
  assert.deepEqual(first, second);
  const wire = JSON.parse(operationBody(first)).purchase;
  assert.deepEqual(normalizePurchase(wire), normalizePurchase(tomatoReceipt));
  const [item] = normalizePurchase(wire).items;
  assert.equal(item.name, 'گوجه خشک');
  assert.match(item.details, /در روغن/);
  assert.match(item.details, /M-Budget/);
  assert.equal(item.quantity, '۱۶۰ گرم');
  assert.equal(item.amountCents, 165);
});

test('batch validation rejects incorrect amounts, dates, duplicate aliases and receipt IDs', () => {
  const entry = { ...equivalentReceipt, receiptId: 'example-1' };
  for (const override of [
    { totalCents: 164 }, { total: 1.66 }, { date: '31.02.2026' }, { فروشگاه: 'Migros' },
    { items: [{ name: 'milk' }] }, { items: [{ name: 'milk', amount: 1.655 }] },
    { items: [{ name: 'milk', amount: 1.66, amountCents: 165 }] },
    { items: [{ name: 'milk', amount: 1.65, نام_عمومی: 'شیر' }] },
    { items: [{ name: 'milk', amount: 1.65, ammount: 2 }] },
    { receiptId: ' example-1 ' },
  ]) {
    const invalid = { ...equivalentReceipt, ...override };
    assert.throws(() => prepareReceipts([entry, invalid], purchaseSections), { status: 400, message: /^فیش ۲/ });
  }
});

test('batch limits account for the UTF-8 bytes in each serialized request', () => {
  const prepare = value => prepareReceipts(value, purchaseSections);
  const receipt = { store: 'Coop', date: '2026-12-10', items: Array(12).fill({ name: 'شیر', details: 'ش'.repeat(750) }) };
  assert.throws(() => prepare(receipt), { status: 400, message: /کیلوبایت/ });
  assert.throws(() => prepare(Array(26).fill(tomatoReceipt)), { status: 400 });
  assert.throws(() => prepare({ ...receipt, items: Array(26).fill({ name: 'شیر' }) }), { status: 400 });
  assert.throws(() => prepare([]), { status: 400 });
});

// Execute the Worker's actual statements against ephemeral SQLite, including the
// single transaction that claims a receipt and writes both inventory and expenses.
function purchaseDatabase(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const file of ['0001_kitchen_state', '0002_expenses', '0004_purchase_imports']) {
    sql.exec(readFileSync(new URL(`../drizzle/${file}.sql`, import.meta.url), 'utf8'));
  }
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => ({
        first: () => statement.get(...args),
        run: () => ({ meta: statement.run(...args) }),
      });
      return { ...bind(), bind };
    },
    batch(writes) {
      sql.exec('BEGIN');
      try {
        const results = writes.map(write => write.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, sql };
}

test('simultaneous imports of one receipt have exactly one stock and expense effect', async t => {
  const { db, sql } = purchaseDatabase(t);
  const results = await Promise.all([importPurchase(db, tomatoReceipt), importPurchase(db, equivalentReceipt)]);
  assert.deepEqual(results.map(result => result.duplicate).sort(), [false, true]);
  const { state } = await readKitchen(db);
  assert.equal(state.inventory.length, 1);
  assert.equal(state.purchased.length, 1);
  assert.equal(sql.prepare('SELECT SUM(amount_cents) AS cents FROM v2_expenses').get().cents, 165);
});

test('an explicit receipt ID may be retried but cannot silently replace another receipt', async t => {
  const { db, sql } = purchaseDatabase(t);
  const receipt = { ...equivalentReceipt, receiptId: 'example-1' };
  assert.equal((await importPurchase(db, receipt)).duplicate, false);
  assert.equal((await importPurchase(db, { ...tomatoReceipt, شناسه_رسید: 'example-1' })).duplicate, true);
  await assert.rejects(importPurchase(db, { ...receipt, store: 'Coop' }), { status: 409 });
  assert.equal((await importPurchase(db, { ...receipt, receiptId: 'example-2' })).duplicate, false);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM v2_expenses').get().n, 2);
});

test('a failed ledger write leaves neither a claim nor stock and can be retried', async t => {
  const { db, sql } = purchaseDatabase(t);
  sql.exec("CREATE TRIGGER fail BEFORE INSERT ON v2_expenses BEGIN SELECT RAISE(ABORT, 'ledger failure'); END");
  await assert.rejects(importPurchase(db, tomatoReceipt), /ledger failure/);
  assert.equal((await readKitchen(db)).revision, null);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM purchase_imports').get().n, 0);
  sql.exec('DROP TRIGGER fail');
  assert.equal((await importPurchase(db, tomatoReceipt)).duplicate, false);
});

test('an older purchase cannot fulfill a later request or bring back a finished product', async t => {
  const { db } = purchaseDatabase(t);
  for (const status of [null, 'active', 'bought']) {
    const { state } = await readKitchen(db);
    if (status) state.depleted.push({ name: 'گوجه خشک', status, props: { تاریخ: '2026-12-12' } });
    else state.shopping.push({ id: 1, text: 'گوجه خشک', requestedOn: '2026-12-12' });
    const before = structuredClone(state);
    const result = applyPurchaseToKitchen(state, normalizePurchase(tomatoReceipt));
    assert.equal(result.historical, 1);
    assert.equal(result.expenses, 1);
    assert.equal(result.archived, 0);
    assert.equal(state.purchased.length, 1);
    assert.deepEqual(state.shopping, before.shopping);
    assert.deepEqual(state.depleted, before.depleted);
    assert.deepEqual(state.inventory, []);
  }
});

test('a current purchase resolves only the matching general name and keeps each priced lot', async t => {
  const { db } = purchaseDatabase(t);
  const { state } = await readKitchen(db);
  state.shopping.push({ id: 1, text: 'سیب زمینی', requestedOn: '2026-12-11' }, { id: 2, text: 'سیب‌زمینی شیرین' });
  state.depleted.push({ name: 'سیب زمینی', status: 'active', props: { تاریخ: '2026-12-10' } });
  const purchase = normalizePurchase({
    date: '2026-12-11', store: 'Migros',
    items: [
      { name: 'سیب زمینی راکلت', quantity: '2 kg', amount: 3.5 },
      { name: 'سیب زمینی', details: 'تازه', quantity: '1 kg', amount: 1.4 },
    ],
  });
  const result = applyPurchaseToKitchen(state, purchase);
  assert.equal(result.archived, 1);
  assert.deepEqual(state.shopping.map(row => row.id), [2]);
  assert.equal(state.depleted[0].status, 'bought');
  assert.deepEqual(state.inventory.map(({ name, props }) => [name, props.مقدار, props.priceCents]), [
    ['سیب‌زمینی', '2 kg', 350], ['سیب‌زمینی', '1 kg', 140],
  ]);
  assert.match(state.inventory[0].props.جزئیات, /راکلت/);
});

test('a refund debits only expenses, leaving shopping requests, stock and history unchanged', async t => {
  const { db } = purchaseDatabase(t);
  const { state } = await readKitchen(db);
  state.shopping.push({ id: 1, text: 'شیر' });
  state.depleted.push({ name: 'شیر', status: 'active', props: { تاریخ: '2026-12-10' } });
  const before = structuredClone(state);
  const refund = { date: '2026-12-11', store: 'Coop', items: [{ name: 'milk', amount: '−۲٫۹۵' }] };
  const purchase = normalizePurchase(refund);
  assert.equal(purchase.costs[0].at(-1), -295);
  assert.equal(purchase.items[0].pantry, false);
  assert.equal(applyPurchaseToKitchen(state, purchase).expenses, 1);
  assert.deepEqual(state, before);
  assert.throws(() => normalizePurchase({ ...refund, items: [{ ...refund.items[0], pantry: true }] }), { status: 400 });
});

test('a pre-translation receipt is still a duplicate when the catalogue now distinguishes fried onions', async t => {
  const { db, sql } = purchaseDatabase(t);
  const original = 'd5a674d6a03183ed5be9301594ecc12df410794bd142fc36b05c6c4fd50af898';
  const receipt = { date: '2026-10-04', store: 'Example', items: [{ name: 'پیاز داغ', details: 'Fried onions 250g', amount: 1.5 }] };
  assert.equal(normalizePurchase(receipt).items[0].name, 'پیاز داغ');
  const insert = sql.prepare("INSERT INTO purchase_imports VALUES (?, ?, '', '{}')");
  insert.run('sha256:' + original, original);
  insert.run('receipt:old', original);
  assert.equal((await importPurchase(db, receipt)).duplicate, true);
  assert.equal((await importPurchase(db, { ...receipt, receiptId: 'old' })).duplicate, true);
  await assert.rejects(importPurchase(db, { ...receipt, receiptId: 'old', date: '2026-10-05' }), { status: 409 });
  assert.equal(sql.prepare('SELECT count(*) AS n FROM v2_expenses').get().n, 0);
});
