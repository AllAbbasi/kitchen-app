import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { kitchenApi, readKitchen } from '../worker/kitchen.mjs';
import { finishIntent, finishReply, undoReply } from '../worker/telegram-finish.mjs';

const message = (text, message_id = 1, id = 101) => ({
  message_id, text, chat: { id, type: 'private' }, from: { id },
});
const callback = (data, id = 101) => ({
  id: 'query-id', from: { id }, data, message: { chat: { id, type: 'private' } },
});
const buttons = result => result.reply_markup.inline_keyboard.map(([button]) => button.callback_data);

async function setup(t, packs = ['fresh']) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const file of ['0001_kitchen_state', '0008_telegram', '0010_telegram_actions']) {
    sql.exec(readFileSync(new URL(`../drizzle/${file}.sql`, import.meta.url), 'utf8'));
  }
  const db = {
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
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => ({
        first: () => statement.get(...args),
        run: () => ({ meta: statement.run(...args) }),
      });
      return { ...bind(), bind };
    },
  };
  const mutate = body => kitchenApi({ method: 'POST' }, { DB: db }, { pathname: '/api/op' }, body);
  for (const details of packs) {
    const response = await mutate({ op: 'inv.add', name: 'شیر', section: 'لبنیات و تخم‌مرغ', details });
    assert.equal(response.status, 200);
  }
  return { db, sql, mutate, state: async () => (await readKitchen(db)).state };
}

test('recognises single finished items in Persian and English without treating questions as commands', () => {
  for (const text of ['/finish milk', '/finish@kitchen_bot milk', 'out of milk!', 'milk is finished.',
    'finished milk', 'finished the milk', 'milk finished', 'milk ran out', 'milk is out', 'no more milk',
    'we’re out of milk', 'I ran out of milk', 'I used up the milk', 'milk’s gone', 'we’ve run out of milk']) {
    assert.equal(finishIntent(text), 'milk');
  }
  for (const text of ['/finish شیر', 'شیر تموم شد', 'شير تمام شده!', 'شیر تموم شده', 'شیر رو تموم کردم', 'دیگه شیر نداریم',
    'شیرمون تموم شد', 'شیرم تموم شد', 'شیر تمومه', 'شیر تمام', 'شیر دیگه نداریم']) {
    assert.equal(finishIntent(text), 'شیر');
  }
  assert.equal(finishIntent('سیب زمینی راکلت تموم شد'), 'سیب زمینی راکلت');
  for (const text of [null, '', '/finished', '/finish', '/stock milk', 'milk', 'milk is finished?',
    'milk is almost finished', 'milk isn’t finished', 'I think milk is finished', 'maybe milk ran out',
    'milk is not finished', 'we are running out of milk', 'milk is nearly gone', 'I haven’t finished milk',
    'شیر تموم نشده', 'شیر هنوز تموم نشده', 'شیر داره تموم میشه', 'شیر تقریبا تمومه', 'شاید شیر تموم شد',
    'شیر تموم شد؟', 'We are not out of milk', 'out of milk and rice', 'شیر و برنج تموم شد', 'milk\nis finished']) {
    assert.equal(finishIntent(text), '');
  }
});

test('a longer product phrase cannot select the general item alone', async t => {
  const { db, state, mutate } = await setup(t);
  assert.equal((await finishReply(db, message('finished milk chocolate'))).reply_markup, undefined);
  assert.equal((await finishReply(db, message('شیر کاکائو تموم شد'))).reply_markup, undefined);
  assert.equal((await state()).inventory.length, 1);
  await mutate({ op: 'inv.add', name: 'شیر', details: 'کاکائو', section: 'لبنیات و تخم‌مرغ' });
  const prompt = await finishReply(db, message('شیر کاکائو تموم شد', 2));
  assert.equal(buttons(prompt).length, 2);
  assert.doesNotMatch(prompt.text, /fresh/);
  const result = await finishReply(db, undefined, callback(buttons(prompt)[0]));
  assert.match(result.text, /هنوز/);
  assert.deepEqual((await state()).inventory.map(item => item.props.جزئیات), ['fresh']);
  assert.deepEqual((await state()).shopping, []);
});

test('a private confirmation consumes the chosen pack once, even with duplicate callbacks', async t => {
  const { db, state } = await setup(t);
  const before = await state();
  const prompt = await finishReply(db, message('/finish milk'));
  assert.equal(prompt.method, 'sendMessage');
  assert.equal(prompt.chat_id, 101);
  assert.match(prompt.text, /Milk/);
  assert.deepEqual(await state(), before);
  const choices = buttons(prompt);
  assert.equal(choices.length, 2);
  assert.ok(choices.every(value => Buffer.byteLength(value) <= 64));
  const replies = await Promise.all([1, 2].map(() => finishReply(db, undefined, callback(choices[0]))));
  assert.ok(replies.every(reply => reply.method === 'answerCallbackQuery' && reply.callback_query_id === 'query-id'));
  assert.equal(replies.filter(reply => reply.text.includes('shopping list')).length, 1);
  assert.equal(replies.filter(reply => reply.text.includes('expired')).length, 1);
  const result = await state();
  assert.equal(result.inventory.length, 0);
  assert.equal(result.depleted.length, 1);
  assert.deepEqual(result.shopping.map(row => row.text), ['شیر']);
});

test('variants require choosing one specific pack and a second choice cannot remove another pack', async t => {
  const { db, state } = await setup(t, ['Fresh 500 ml', 'UHT 1 litre']);
  const prompt = await finishReply(db, message('شیر تموم شد'));
  assert.match(prompt.text, /کدام بسته/);
  assert.match(prompt.text, /Fresh 500 ml/);
  assert.match(prompt.text, /UHT 1 litre/);
  const [first, second] = buttons(prompt);
  const reply = await finishReply(db, undefined, callback(second));
  assert.match(reply.text, /هنوز/);
  await finishReply(db, undefined, callback(first));
  const result = await state();
  assert.deepEqual(result.inventory.map(item => item.props.جزئیات), ['Fresh 500 ml']);
  assert.deepEqual(result.shopping, []);
  assert.deepEqual(result.depleted, []);
});

test('cancel, expiry, replayed messages, wrong owner, and changed item IDs never remove stock', async t => {
  const { db, sql, state } = await setup(t);
  const before = await state();
  const [finish, cancel] = buttons(await finishReply(db, message('/finish milk')));
  for (const bad of [callback(finish, 202), callback(finish.replace(/:\d+$/, ':99')),
    { ...callback(finish), from: { id: 202 } }, { ...callback(finish), message: { chat: { type: 'group', id: 101 } } }]) {
    await finishReply(db, undefined, bad);
  }
  const cancelled = await finishReply(db, undefined, callback(cancel));
  assert.equal(cancelled.text, 'OK, nothing was saved.');
  await finishReply(db, undefined, callback(finish));
  assert.equal((await finishReply(db, message('/finish milk'))).reply_markup, undefined);
  const [expires] = buttons(await finishReply(db, message('/finish milk', 2)));
  sql.exec('UPDATE telegram_finish_intents SET expires_at = 0');
  await finishReply(db, undefined, callback(expires));
  const [old] = buttons(await finishReply(db, message('/finish milk', 3)));
  await finishReply(db, message('/finish milk', 4));
  await finishReply(db, undefined, callback(old));
  assert.deepEqual(await state(), before);
});

test('an edited or removed item invalidates its confirmation before the write', async t => {
  const { db, mutate, state } = await setup(t);
  const [first] = buttons(await finishReply(db, message('/finish milk')));
  const [{ id }] = (await state()).inventory;
  assert.equal((await mutate({ op: 'inv.set', id, details: 'a new pack' })).status, 200);
  assert.match((await finishReply(db, undefined, callback(first))).text, /changed/);
  assert.equal((await state()).inventory.length, 1);
  const [second] = buttons(await finishReply(db, message('/finish milk', 2)));
  assert.equal((await mutate({ op: 'inv.remove', id })).status, 200);
  assert.match((await finishReply(db, undefined, callback(second))).text, /changed/);
  assert.equal((await state()).shopping.length, 0);
});

test('unrelated commands, missing products and malformed requests are safe', async t => {
  const { db, state } = await setup(t);
  const before = await state();
  assert.equal(await finishReply(db, message('/finished')), null);
  assert.equal(await finishReply(db, undefined, callback('other:1')), null);
  assert.equal((await finishReply(db, message('/finish'))).reply_markup, undefined);
  assert.equal((await finishReply(db, message('/finish almond milk'))).reply_markup, undefined);
  assert.equal((await finishReply(db, undefined, callback('finish:invalid'))).method, 'answerCallbackQuery');
  assert.deepEqual(await state(), before);
});

test('bare names and finished phrases immediately transfer one pack by canonical name', async t => {
  for (const text of ['شیر', 'شیر تموم', 'milk', 'out of milk']) {
    const { db, mutate, state } = await setup(t, []);
    await mutate({ op: 'inv.add', name: 'شیر کامل', section: 'لبنیات و تخم‌مرغ' });
    const reply = await finishReply(db, message(text));
    assert.equal(reply?.method, 'sendMessage', text);
    assert.match(reply.text, /شیر|Milk/);
    assert.equal(reply.reply_markup, undefined);
    assert.equal((await state()).inventory.length, 0);
    assert.deepEqual((await state()).shopping.map(row => [row.text, row.details]), [['شیر', '']]);
    assert.equal((await state()).depleted.length, 1);
    await finishReply(db, message(text, 2));
    assert.equal((await state()).shopping.length, 1);
    assert.equal((await state()).depleted.length, 1);
  }
});

test('a replay after restocking cannot finish a new pack', async t => {
  const { db, mutate, state } = await setup(t);
  await mutate({ op: 'inv.add', name: 'سیب زمینی راکلت', section: 'میوه‌ها و صیفی‌جات' });
  await Promise.all([1, 2].map(() => finishReply(db, message('سیب زمینی'))));
  assert.deepEqual((await state()).shopping.map(row => row.text), ['سیب‌زمینی']);
  await mutate({ op: 'inv.add', name: 'سیب زمینی', section: 'میوه‌ها و صیفی‌جات' });
  const stocked = await state();
  await finishReply(db, message('سیب زمینی'));
  assert.deepEqual(await state(), stocked);
});

test('active depletion can create one missing list entry and undo leaves depletion intact', async t => {
  const { db, state, mutate } = await setup(t);
  await mutate({ op: 'inv.remove', name: 'شیر' });
  const before = await state();
  await finishReply(db, message('شیر'));
  await finishReply(db, message('شیر تموم', 2));
  assert.deepEqual((await state()).shopping.map(row => row.text), ['شیر']);
  assert.deepEqual((await state()).depleted, before.depleted);
  const undone = await undoReply(db, 101, true, 3);
  assert.equal(undone.method, 'sendMessage');
  assert.match(undone.text, /\p{Script=Arabic}/u);
  assert.deepEqual((await state()).shopping, []);
  assert.deepEqual((await state()).depleted, before.depleted);
});

test('an explicit shopping addition takes the product out of the pantry and works in a new kitchen', async t => {
  const { db, state, mutate } = await setup(t, []);
  await finishReply(db, message('+ milk'));
  assert.deepEqual((await state()).shopping.map(row => row.text), ['شیر']);
  await mutate({ op: 'inv.add', name: 'شیر', section: 'لبنیات و تخم‌مرغ' });
  await finishReply(db, message('+ شیر', 2));
  const snapshot = await readKitchen(db);
  assert.deepEqual(snapshot.state.inventory, []);
  assert.deepEqual(snapshot.state.depleted.map(row => [row.name, row.status]), [['شیر', 'active']]);
  assert.deepEqual(snapshot.state.shopping.map(row => row.text), ['شیر']);
  await finishReply(db, message('+ milk', 3));
  assert.deepEqual(await readKitchen(db), snapshot);
  await finishReply(db, message('+ kumquats', 4));
  assert.deepEqual((await state()).shopping.map(row => row.text), ['شیر', 'kumquats']);
});

test('finish all is atomic, scoped to one family and undo restores the original low request', async t => {
  const { db, mutate, state } = await setup(t, ['First', 'Second']);
  await mutate({ op: 'inv.low', id: 1 });
  await mutate({ op: 'inv.add', name: 'برنج', section: 'خشکبار، تنقلات و غلات' });
  const before = await state();
  const prompt = await finishReply(db, message('milk'));
  const all = buttons(prompt).find(value => value.endsWith(':all'));
  assert.ok(all);
  assert.deepEqual(await state(), before);
  await Promise.all([1, 2].map(() => finishReply(db, undefined, callback(all))));
  assert.deepEqual((await state()).inventory.map(item => item.name), ['برنج']);
  assert.deepEqual((await state()).shopping.map(row => row.id), [before.shopping[0].id]);
  assert.equal((await state()).depleted.length, 1);
  await undoReply(db, 101, false);
  assert.deepEqual(await state(), before);
  await finishReply(db, undefined, callback(all));
  assert.deepEqual(await state(), before);
});

test('undo is one-use and cannot undo another owner, a newer action via replay, or a subsequent edit', async t => {
  const { db, state, mutate } = await setup(t);
  const before = await state();
  await finishReply(db, message('milk'));
  assert.equal((await state()).inventory.length, 0);
  await undoReply(db, 202, false, 2);
  assert.equal((await state()).inventory.length, 0);
  await Promise.all([1, 2].map(() => undoReply(db, 101, false, 2)));
  assert.deepEqual((await state()).inventory, before.inventory);
  assert.deepEqual((await state()).shopping, []);
  const restored = await readKitchen(db);
  await finishReply(db, message('milk'));
  await undoReply(db, 101, false, 3);
  assert.deepEqual(await readKitchen(db), restored);
  await finishReply(db, message('+ rice', 4));
  await undoReply(db, 101, false, 2);
  assert.deepEqual((await state()).shopping.map(row => row.text), ['برنج']);
  await mutate({ op: 'inv.set', id: 1, details: 'edited' });
  const edited = await readKitchen(db);
  await undoReply(db, 101, false, 5);
  assert.deepEqual(await readKitchen(db), edited);
});

test('expiry and intervening menu changes prevent undo', async t => {
  const { db, sql, state } = await setup(t);
  await finishReply(db, message('milk'));
  await finishReply(db, message('+ rice', 2));
  await undoReply(db, 101, false, 3);
  assert.deepEqual((await state()).shopping.map(row => row.text), ['شیر']);
  await finishReply(db, message('+ rice', 4));
  sql.exec('UPDATE telegram_actions SET expires_at = 0');
  await undoReply(db, 101, true, 5);
  assert.deepEqual((await state()).shopping.map(row => row.text), ['شیر', 'برنج']);
});

test('bare names must match precisely and cannot be questions, commands or uncertain phrases', async t => {
  const { db, state } = await setup(t);
  const before = await state();
  for (const text of ['milk?', 'شیر؟', 'milk chocolate', 'شیر کاکائو', 'شیر تموم نشده', 'شیر نزدیکه تموم شه',
    'شیر هنوز داریم', 'milk is almost finished', 'price milk', 'قیمت شیر', 'hello', '/stock milk', '+ milk?',
    '+ milk and rice', '+', 'milk\n', 'milk /', 'شیر تموم شد؟']) {
    await finishReply(db, message(text));
  }
  assert.deepEqual(await state(), before);
});

test('language preference follows the owner and explicit finish stays opt-in for depleted products', async t => {
  const { db, mutate, state } = await setup(t);
  await mutate({ op: 'inv.remove', name: 'شیر' });
  const prompt = await finishReply(db, message('/finish شیر'), undefined, false);
  assert.match(prompt.text, /Milk/);
  assert.equal((await state()).shopping.length, 0);
  const [add] = buttons(prompt);
  assert.ok(add.endsWith(':add'));
  const done = await finishReply(db, undefined, callback(add), true);
  assert.match(done.text, /لیست خرید/);
  assert.deepEqual((await state()).shopping.map(row => row.text), ['شیر']);
  const reply = await finishReply(db, message('+ rice', 2), undefined, true);
  assert.match(reply.text, /برنج/);
});

test('a failed batch can retry while an intervening pantry revision prevents a stale finish', async t => {
  const { db, sql, state, mutate } = await setup(t);
  const before = await state();
  const [finish] = buttons(await finishReply(db, message('/finish milk')));
  sql.exec("CREATE TRIGGER interrupted BEFORE UPDATE ON kitchen_state BEGIN SELECT RAISE(ABORT, 'interrupted'); END;");
  await assert.rejects(() => finishReply(db, undefined, callback(finish)), /interrupted/);
  assert.deepEqual(await state(), before);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_actions').get().n, 0);
  sql.exec('DROP TRIGGER interrupted');
  await finishReply(db, undefined, callback(finish));
  assert.equal((await state()).inventory.length, 0);
  await undoReply(db, 101, false);
  const racingDB = {
    ...db,
    async batch(writes) {
      await mutate({ op: 'inv.set', id: 1, details: 'new info' });
      return db.batch(writes);
    },
  };
  await finishReply(racingDB, message('milk', 2));
  assert.equal((await state()).inventory[0].props.جزئیات, 'new info');
  assert.equal((await state()).shopping.length, 0);
});
