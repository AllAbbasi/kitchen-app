import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { getExpensePeriod } from '../expenses/ledger.mjs';
import { importPurchase } from '../purchases/worker.mjs';
import { readKitchen } from '../worker/kitchen.mjs';
import { createDraft, draftReply, openDraft } from '../worker/telegram-draft.mjs';

const owner = 1234;
const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const receipt = 'Migros\nMilk UHT 1L 2.50\nBread 1.00\nDiscount -0.20\nTotal CHF 3.30\n20.12.2026';

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  for (const migration of ['0001_kitchen_state', '0002_expenses', '0004_purchase_imports', '0008_telegram', '0009_telegram_drafts', '0010_telegram_actions']) {
    sql.exec(readFileSync(new URL(`../drizzle/${migration}.sql`, import.meta.url), 'utf8'));
  }
  const db = {
    prepare(query) {
      const stmt = sql.prepare(query);
      const bind = (...args) => ({
        first: () => stmt.get(...args) ?? null,
        run: () => ({ meta: stmt.run(...args) }),
      });
      return { ...bind(), bind };
    },
    batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map(stmt => stmt.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  for (const id of [first, second]) {
    sql.prepare("INSERT INTO telegram_receipts VALUES(?, ?, 'file', datetime('now'), unixepoch()+3600)").run(id, owner);
  }
  const open = (id = first) => openDraft(db, owner, id, false);
  const create = (text = receipt, id = first, fa = false) => createDraft(db, owner, id, text, fa);
  const press = (view, action, who) => draftReply(db, who, null, {
    data: button(view, action).callback_data, from: { id: who }, message: { chat: { type: 'private', id: who } },
  }, false);
  // Less common corrections sit behind «Fix».
  const tap = async (view, action, who = owner) =>
    press(button(view, action) ? view : await press(view, 'more', who), action, who);
  const reply = (prompt, text, who = owner) => draftReply(db, who, {
    text, from: { id: who }, chat: { type: 'private', id: who },
    reply_to_message: { text: prompt.text, from: { is_bot: true } },
  }, null, false);
  const edit = async (view, field, text) => reply(await tap(view, field), text);
  const paid = () => sql.prepare('SELECT sum(amount_cents) AS total FROM v2_expenses').get().total;
  return { db, sql, open, create, tap, reply, edit, paid };
}

function button(view, action) {
  return view.reply_markup?.inline_keyboard?.flat().find(item => item.callback_data?.endsWith(':' + action));
}

function shoppingDraft(db, items = [{ name: 'Milk' }], fa = false) {
  return createDraft(db, owner, first, '', fa, { pantryOnly: true, destination: 'shopping', items });
}

test('a shopping draft is editable and only its current shopping button can change the kitchen', async t => {
  const { db, sql, paid, edit, tap, open } = fixture(t);
  const view = await shoppingDraft(db, [{ name: 'شیر کامل', quantity: '۲ لیتر', amount: 12 }], true);
  assert.match(view.text, /خرید/);
  assert.doesNotMatch(view.text, /CHF|تاریخ موجودی/);
  assert.ok(button(view, 'shopping'));
  for (const action of ['save', 'pantry', 'sum', 'stock', 'total']) assert.equal(button(view, action), undefined);
  const changed = await edit(view, 'edit', '۱ شیر | بدون لاکتوز | ۱ لیتر');
  const more = await edit(changed, 'add', 'Rice | Basmati | 2 kg');
  assert.match(more.text, /Shopping list/);
  assert.match(more.text, /Basmati · 2 kg/);
  await tap(view, 'shopping');
  await tap(more, 'shopping', owner + 1);
  for (const action of ['save', 'pantry']) {
    const data = button(more, 'shopping').callback_data.replace(/:shopping$/, ':' + action);
    await draftReply(db, owner, null, { data }, false);
  }
  assert.equal((await readKitchen(db)).revision, null);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM purchase_imports').get().n, 0);
  const replies = await Promise.all([tap(more, 'shopping'), tap(more, 'shopping')]);
  assert.equal(replies.filter(r => /✅/.test(r.text)).length, 1);
  assert.equal(await open(), null);
  await tap(more, 'shopping');
  sql.prepare("INSERT INTO telegram_receipts VALUES(?, ?, 'file', datetime('now'), unixepoch()+3600)").run(first, owner);
  assert.equal(await shoppingDraft(db), null);
  const { state, revision } = await readKitchen(db);
  assert.equal(revision, 0);
  assert.deepEqual(state.shopping.map(row => row.text), ['شیر', 'برنج']);
  assert.match(state.shopping[0].details, /بدون لاکتوز.*۱ لیتر/);
  assert.match(state.shopping[1].details, /Basmati.*2 kg/);
  assert.deepEqual(state.inventory, []);
  assert.deepEqual(state.purchased, []);
  assert.deepEqual(state.depleted, []);
  assert.equal(paid(), null);
  const saved = sql.prepare('SELECT import_key, result_json FROM purchase_imports').get();
  assert.equal(saved.import_key, 'receipt:telegram:' + first);
  assert.equal(JSON.parse(saved.result_json).destination, 'shopping');
});

test('shopping drafts merge general names and take what is listed out of the pantry', async t => {
  const { db, sql, paid, tap } = fixture(t);
  const { state } = await readKitchen(db);
  state.inventory.push({ id: ++state.inventoryId, name: 'شیر', props: { مقدار: '250 ml' } });
  state.shopping.push({ id: ++state.shoppingId, text: 'شیر', details: 'Local', starred: true, note: 'Keep', priceCents: 350 });
  sql.prepare('INSERT INTO kitchen_state VALUES(1, 3, ?)').run(JSON.stringify(state));
  const view = await shoppingDraft(db, [
    { name: 'Milk', quantity: '1 L', details: 'UHT' }, { name: 'شیر کامل', details: 'Organic' },
    { name: 'Zorbo', quantity: '3 packs' }, { name: 'Zorbo', quantity: '3 packs' },
  ]);
  await tap(view, 'shopping');
  const after = await readKitchen(db);
  assert.equal(after.revision, 4);
  assert.deepEqual(after.state.inventory, []);
  assert.deepEqual(after.state.depleted.map(row => [row.name, row.status, row.props.مقدار]), [['شیر', 'active', '250 ml']]);
  assert.equal(after.state.shopping.length, 2);
  const [milk, other] = after.state.shopping;
  assert.match(milk.details, /Local.*UHT.*1 L.*Organic/);
  assert.deepEqual([milk.starred, milk.note, milk.priceCents], [true, 'Keep', 350]);
  assert.equal(other.details, '3 packs');
  assert.equal(paid(), null);
});

test('concurrent shopping lists retry against the winning kitchen revision and keep both edits', async t => {
  const { db, tap, sql } = fixture(t);
  const firstList = await shoppingDraft(db);
  const secondList = await createDraft(db, owner, second, '', false, {
    pantryOnly: true, destination: 'shopping', items: [{ name: 'Rice' }],
  });
  const batch = db.batch;
  let original;
  db.batch = statements => {
    original ??= statements;
    return batch(statements);
  };
  await Promise.all([tap(firstList, 'shopping'), tap(secondList, 'shopping')]);
  // Replaying the original write request after a lost response must not
  // overwrite the second list, even if it still has its first attempt token.
  batch(original);
  const { state, revision } = await readKitchen(db);
  assert.equal(revision, 1);
  assert.deepEqual(state.shopping.map(item => item.text).sort(), ['برنج', 'شیر']);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM purchase_imports').get().n, 2);
});

test('a failed shopping batch is fully retryable and an edit during save invalidates the old revision', async t => {
  const { db, sql, tap, open } = fixture(t);
  const view = await shoppingDraft(db);
  sql.exec("CREATE TRIGGER fail BEFORE DELETE ON telegram_receipts BEGIN SELECT RAISE(ABORT, 'test'); END");
  assert.ok(button(await tap(view, 'shopping'), 'shopping'));
  assert.equal((await readKitchen(db)).revision, null);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM purchase_imports').get().n, 0);
  sql.exec('DROP TRIGGER fail');
  const batch = db.batch;
  db.batch = statements => {
    db.batch = batch;
    sql.prepare('UPDATE telegram_drafts SET revision = ? WHERE id = ?').run('c'.repeat(32), first);
    return batch(statements);
  };
  await tap(view, 'shopping');
  assert.equal((await readKitchen(db)).revision, null);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM purchase_imports').get().n, 0);
  await tap(await open(), 'shopping');
  assert.equal((await readKitchen(db)).state.shopping.length, 1);
});

test('forged shopping buttons cannot reroute an existing pantry or expense draft', async t => {
  const { db, create, paid } = fixture(t);
  const pantry = await createDraft(db, owner, first, '', false, { pantryOnly: true, items: [{ name: 'Eggs' }] });
  const purchase = await create(receipt, second);
  for (const view of [pantry, purchase]) {
    const data = button(view, 'pantry').callback_data.replace(/:pantry$/, ':shopping');
    await draftReply(db, owner, null, { data }, false);
  }
  assert.equal((await readKitchen(db)).revision, null);
  assert.equal(paid(), null);
});

test('a reviewed receipt requires one explicit save and shares the website import key', async t => {
  const { create, tap, db, open, paid, sql } = fixture(t);
  const view = await create();
  assert.match(view.text, /Migros.*2026-12-20/);
  assert.match(view.text, /Milk.*UHT.*2\.50/);
  assert.match(view.text, /3\.30/);
  assert.deepEqual(view.reply_markup.inline_keyboard.flat().map(item => item.callback_data.split(':').at(-1)),
    ['save', 'pantry', 'more', 'cancel']);
  assert.equal(paid(), null);
  const responses = await Promise.all([tap(view, 'save'), tap(view, 'save')]);
  assert.ok(responses.some(result => /Saved/.test(result.text)));
  assert.equal(paid(), 330);
  assert.equal((await readKitchen(db)).state.inventory.length, 2);
  assert.equal(sql.prepare('SELECT import_key FROM purchase_imports').get().import_key, 'receipt:telegram:' + first);
  assert.equal(await open(), null);
  await tap(view, 'save');
  assert.equal(paid(), 330);
});

test('a Telegram edit requires a direct reply to its current bot prompt and is scoped to one receipt', async t => {
  const { create, tap, open, db, reply, paid } = fixture(t);
  const view = await create();
  const other = await create('Coop\nMilk 2.00\nTotal 2.00\n18.12.2026', second);
  const prompt = await tap(view, 'store');
  const otherPrompt = await tap(other, 'store');
  assert.match(prompt.ask, /^draft:[a-f0-9]{16}$/);
  assert.equal(await draftReply(db, owner, { text: 'milk' }, null, false), null);
  assert.equal(await draftReply(db, owner, null, { data: 'other' }, false), null);
  assert.equal(await draftReply(db, owner, { text: 'milk', reply_to_message: { text: prompt.text } }, null, false), null);
  await reply(prompt, 'Unknown', owner + 1);
  await reply(otherPrompt, 'Denner');
  const changed = await reply(prompt, 'Lidl');
  assert.match(changed.text, /Lidl/);
  assert.match((await open(second)).text, /Denner/);
  await reply(prompt, 'Duplicate');
  await tap(view, 'save');
  await tap(view, 'cancel');
  assert.equal((await open()).text, changed.text);
  assert.equal(paid(), null);
  assert.equal((await create()).text, changed.text);
  await tap(changed, 'save');
  assert.equal(paid(), 330);
});

test('edits support corrected prices, names, details, removal and discounts, with a total guard', async t => {
  const { create, edit, tap, paid, db } = fixture(t);
  let view = await create();
  view = await edit(view, 'edit', '۱ ۲٫۲۵');
  assert.match(view.text, /UHT.*2\.25/);
  assert.equal(button(view, 'save'), undefined);
  view = await edit(view, 'edit', '1 Milk | Bio 1L 2.50');
  assert.match(view.text, /Milk.*Bio 1L.*2\.50/);
  view = await edit(view, 'remove', '۲');
  assert.doesNotMatch(view.text, /Bread/);
  view = await edit(view, 'add', 'Eggs 3,00');
  view = await edit(view, 'total', '5.30');
  assert.equal(paid(), null);
  await tap(view, 'save');
  assert.equal(paid(), 530);
  const { inventory } = (await readKitchen(db)).state;
  assert.equal(inventory.length, 2);
  assert.match(inventory.find(row => row.name === 'شیر').props.جزئیات, /Bio 1L/);
});

test('unreadable images allow a fresh scan, pasting receipt text, or manual entry in the chat', async t => {
  const { create, tap, edit, reply, paid, sql } = fixture(t);
  let view = await create('');
  assert.equal(button(view, 'save'), undefined);
  assert.ok(view.reply_markup.inline_keyboard.flat().some(row => row.callback_data === 'rescan:' + first.slice(0, 32)));
  view = await edit(view, 'paste', 'Denner\nMilk 1.50\nTotal 1.50');
  assert.equal(button(view, 'save'), undefined);
  view = await tap(view, 'today');
  assert.ok(view.text.includes(getExpensePeriod().today));
  await tap(view, 'save');
  assert.equal(paid(), 150);
  view = await create('garbled', second);
  view = await edit(view, 'store', 'Otto’s');
  const retry = await edit(view, 'date', '31.02.2026');
  assert.match(retry.ask, /^draft:[a-f0-9]{16}$/);
  view = await reply(retry, '۰۱.۱۲.۲۰۲۶');
  view = await edit(view, 'add', 'شیر ۱٫۷۵');
  view = await edit(view, 'total', '1.75');
  await tap(view, 'save');
  assert.equal(paid(), 325);
  assert.equal(sql.prepare('SELECT date FROM v2_expenses WHERE amount_cents=175').get().date, '2026-12-01');
});

test('rescan fills a blank draft and stale buttons cannot discard or save the replacement', async t => {
  const { create, open, tap, paid, sql } = fixture(t);
  const empty = await create('');
  const ready = await create(receipt, first, true);
  assert.match(ready.text, /شیر/);
  await tap(empty, 'cancel');
  assert.ok(await open());
  await tap(ready, 'cancel');
  assert.equal(await open(), null);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_drafts').get().n, 0);
  await tap(ready, 'save');
  assert.equal(paid(), null);
});

test('foreign, expired, dismissed and already imported receipts cannot be opened or saved', async t => {
  const { create, open, tap, db, sql, paid } = fixture(t);
  assert.equal(await createDraft(db, owner + 1, first, receipt, false), null);
  const view = await create();
  assert.equal(await openDraft(db, owner + 1, first, false), null);
  await tap(view, 'save', owner + 1);
  assert.equal(paid(), null);
  sql.prepare('UPDATE telegram_receipts SET expires_at=0 WHERE id=?').run(first);
  assert.equal(await open(), null);
  await tap(view, 'save');
  assert.equal(paid(), null);
  const another = await create(receipt, second);
  await importPurchase(db, { store: 'Coop', date: '2026-12-20', receiptId: 'telegram:' + second, items: [{ name: 'Rice', amount: 4 }] });
  assert.equal(await open(second), null);
  await tap(another, 'save');
  assert.equal(paid(), 400);
  sql.exec('DELETE FROM telegram_receipts');
  assert.equal(await create(), null);
});

test('failed imports can be retried without stale locks or partial expenses', async t => {
  const { sql, create, tap, open, paid } = fixture(t);
  const view = await create();
  sql.exec("CREATE TRIGGER fail BEFORE INSERT ON v2_expenses BEGIN SELECT RAISE(ABORT, 'test'); END");
  const error = await tap(view, 'save');
  assert.ok(button(error, 'save'));
  assert.equal(paid(), null);
  sql.exec('DROP TRIGGER fail');
  await tap(await open(), 'save');
  assert.equal(paid(), 330);
});

test('one pantry-only tap ignores money, skips non-stock rows and uses today when no date was found', async t => {
  const { create, tap, edit, db, paid } = fixture(t);
  let view = await create('Milk 2.1O\nBread 1.00\nSoap 2.00\nDiscount -0.20');
  view = await edit(view, 'stock', '3');
  assert.equal(button(view, 'save'), undefined);
  assert.ok(button(view, 'pantry'));
  await Promise.all([tap(view, 'pantry'), tap(view, 'pantry')]);
  const { inventory } = (await readKitchen(db)).state;
  assert.equal(inventory.length, 2);
  assert.ok(inventory.every(row => row.props.priceCents === undefined && row.props.خرید === getExpensePeriod().today));
  assert.equal(paid(), null);
});

test('a photo missing all prices can stock its labels without storing raw OCR or charging the total', async t => {
  const { create, tap, db, paid, sql } = fixture(t);
  const view = await create([
    'Denner', 'Rue de la Gare 1', 'M Description Montant', 'B Le Gruyère salé 240g', 'B Pain bis 500g',
    'Total CHF 6.05', 'Mastercard 6.05', 'XXXX 1111', '20.12.2026',
  ].join('\n'), first, true);
  assert.match(view.text, /پنیر گرویر.*240g/);
  assert.match(view.text, /نان تیره.*500g/);
  assert.ok(button(view, 'pantry'));
  assert.equal(button(view, 'save'), undefined);
  const { payload } = sql.prepare('SELECT payload FROM telegram_drafts').get();
  assert.doesNotMatch(payload, /Mastercard|1111|Gare|Description|source|\?\.\?\?/);
  const data = button(view, 'pantry').callback_data.replace(/:pantry$/, ':save');
  await draftReply(db, owner, null, { data }, true);
  assert.equal((await readKitchen(db)).state.inventory.length, 0);
  await tap(view, 'pantry');
  const { inventory } = (await readKitchen(db)).state;
  assert.deepEqual(inventory.map(row => row.props.مقدار), ['240g', '500g']);
  assert.ok(inventory.every(row => row.props.خرید === '2026-12-20' && row.props.priceCents === undefined));
  assert.equal(paid(), null);
});

test('a mixed receipt keeps known prices and discounts, requires missing prices for expenses and can stock all products', async t => {
  const { create, tap, edit, db, paid } = fixture(t);
  const raw = 'Migros\nMilk 2.10\nBread\nRice 3.25\nDiscount -0.20\nTotal CHF 6.15\n20.12.2026';
  const view = await create(raw);
  assert.match(view.text, /1\. Milk.*2\.10\n2\. Bread.*\?\n3\. Rice.*3\.25\n4\. Discount.*-0\.20/);
  assert.ok(button(view, 'pantry'));
  assert.equal(button(view, 'save'), undefined);
  const data = button(view, 'pantry').callback_data.replace(/:pantry$/, ':save');
  await draftReply(db, owner, null, { data }, false);
  assert.equal((await readKitchen(db)).state.inventory.length, 0);
  await tap(view, 'pantry');
  assert.deepEqual((await readKitchen(db)).state.inventory.map(row => row.name), ['شیر', 'نان', 'برنج']);
  assert.equal(paid(), null);
  const corrected = await edit(await create(raw, second), 'edit', '2 1.00');
  await tap(corrected, 'save');
  assert.equal(paid(), 615);
});

test('a mixed photo without a printed total cannot accept a subtotal for an incomplete purchase', async t => {
  const { create, tap, paid, db } = fixture(t);
  const view = await create('Coop\nMilk 2.50\nBread\n20.12.2026');
  assert.equal(button(view, 'sum'), undefined);
  assert.equal(button(view, 'save'), undefined);
  await tap(view, 'pantry');
  assert.equal((await readKitchen(db)).state.inventory.length, 2);
  assert.equal(paid(), null);
});

test('a single recognizable photo label can stock an item without turning stray OCR into a purchase', async t => {
  const { create, tap, paid, db } = fixture(t);
  const view = await create('Lait 1L');
  assert.ok(button(view, 'pantry'));
  assert.equal(button(view, 'save'), undefined);
  await tap(view, 'pantry');
  assert.equal((await readKitchen(db)).state.inventory[0].props.مقدار, '1L');
  assert.equal(paid(), null);
  const garbled = await create('garbled', second);
  assert.equal(button(garbled, 'pantry'), undefined);
});

test('a balanced photo ignores unrelated header text and keeps the regular sales receipt draft', async t => {
  const { create, tap, paid } = fixture(t);
  const view = await create('Migros\nExemple Centre\nLait 1L 1.75\nTotal CHF 1.75\n20.12.2026');
  assert.match(view.text, /Milk.*1\.75/);
  assert.doesNotMatch(view.text, /Exemple/);
  await tap(view, 'save');
  assert.equal(paid(), 175);
});

test('an empty photo accepts manual item names without prices', async t => {
  const { create, edit, tap, db, paid } = fixture(t);
  const view = await edit(await create(''), 'add', 'Milk | UHT 1L');
  assert.equal(button(view, 'save'), undefined);
  await tap(view, 'pantry');
  const { inventory } = (await readKitchen(db)).state;
  assert.equal(inventory[0].name, 'شیر');
  assert.match(inventory[0].props.جزئیات, /UHT 1L/);
  assert.equal(paid(), null);
});

test('a mistyped price cannot replace the item name or leave an old price silently in place', async t => {
  const { create, edit, open, reply } = fixture(t);
  const preview = await create();
  const prompt = await edit(preview, 'edit', '1 2.O5');
  assert.match(prompt.ask, /^draft:[a-f0-9]{16}$/);
  assert.equal((await open()).text, preview.text);
  assert.match((await reply(prompt, '۱ ۲٫۰۵')).text, /Milk.*2\.05/);
});

test('a pantry edit can correct a wrong quantity separately from the details', async t => {
  const { edit, db } = fixture(t);
  const view = await createDraft(db, owner, first, '', false, {
    pantryOnly: true, items: [{ name: 'Milk', details: 'UHT', quantity: '10 L' }],
  });
  const changed = await edit(view, 'edit', '1 Milk | UHT | 1 L');
  assert.match(changed.text, /Milk · UHT · 1 L/);
  assert.doesNotMatch(changed.text, /10 L/);
  const more = await edit(changed, 'add', 'Rice || 2 kg');
  assert.match(more.text, /Rice · 2 kg/);
});

test('a structured photo list permits unpriced edits and never offers or accepts expense actions', async t => {
  const { tap, edit, db, paid } = fixture(t);
  let view = await createDraft(db, owner, first, receipt, true, {
    pantryOnly: true, items: [{ name: 'شیر', details: 'کم چرب', quantity: '۱ لیتر' }],
  });
  assert.match(view.text, /شیر.*کم چرب.*۱ لیتر/);
  assert.doesNotMatch(view.text, /CHF/);
  view = await edit(view, 'edit', '۱ شیر | بدون لاکتوز');
  view = await edit(view, 'add', 'هویج');
  for (const action of ['total', 'save', 'sum', 'stock']) assert.equal(button(view, action), undefined);
  const data = button(view, 'pantry').callback_data.replace(/:pantry$/, ':save');
  await draftReply(db, owner, null, { data }, true);
  assert.equal((await readKitchen(db)).state.inventory.length, 0);
  await tap(view, 'pantry');
  const { inventory } = (await readKitchen(db)).state;
  assert.equal(inventory.length, 2);
  const milk = inventory.find(item => item.name === 'شیر');
  assert.match(milk.props.جزئیات, /بدون لاکتوز/);
  assert.equal(milk.props.مقدار, '۱ لیتر');
  assert.equal(paid(), null);
});

test('large drafts show all item numbers and fit Telegram message and callback limits', async t => {
  const { create } = fixture(t);
  const lines = Array.from({ length: 25 }, (_, i) => 'Rice ' + i + 'r'.repeat(130) + ' 1.00');
  const view = await create(['Coop', ...lines, 'Total 25.00', '01.12.2026'].join('\n'));
  assert.ok(view.text.length <= 3900);
  assert.match(view.text, /25\..*1\.00/);
  for (const { callback_data } of view.reply_markup.inline_keyboard.flat()) {
    assert.ok(Buffer.byteLength(callback_data) <= 64);
    assert.match(callback_data, /^draft:/);
  }
});
