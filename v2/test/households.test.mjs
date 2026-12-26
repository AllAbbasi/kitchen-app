import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker, { Household } from '../worker/index.mjs';

const host = 'https://kitchen.example';
const basic = 'Basic ' + btoa('kitchen:test-only-kitchen-password');
const tables = ['kitchen_state', 'v2_expenses', 'recipe_favorites', 'recipe_cooking_log', 'purchase_imports', 'monthly_budgets'];

// The storage interface a Durable Object gets, on node:sqlite.
function storage(sql) {
  return {
    sql: {
      exec(query, ...args) {
        const statement = sql.prepare(query);
        const rows = statement.columns().length ? statement.all(...args) : (statement.run(...args), []);
        return { toArray: () => rows, one: () => rows[0] };
      },
    },
    transactionSync(action) {
      sql.exec('BEGIN');
      try {
        const result = action();
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function fixture(t) {
  const main = new DatabaseSync(':memory:');
  t.after(() => main.close());
  const drizzle = new URL('../drizzle/', import.meta.url);
  for (const name of readdirSync(drizzle).filter(name => name.endsWith('.sql')).sort()) {
    main.exec(readFileSync(new URL(name, drizzle), 'utf8'));
  }
  const statement = (query, args = []) => ({
    bind: (...values) => statement(query, values),
    first: async () => main.prepare(query).get(...args) ?? null,
    all: async () => ({ results: main.prepare(query).all(...args) }),
    run: async () => statement(query, args).now(),
    now() {
      const prepared = main.prepare(query);
      return prepared.columns().length ? { results: prepared.all(...args) } : { results: [], meta: prepared.run(...args) };
    },
  });
  const env = {
    KITCHEN_STANDALONE: '1', KITCHEN_ACCESS_PASSWORD: 'test-only-kitchen-password',
    DB: { prepare: query => statement(query), batch: async list => storage(main).transactionSync(() => list.map(item => item.now())) },
    ASSETS: { fetch: async () => Response.json([{ id: 'r/1', name: 'املت' }]) },
  };
  const homes = new Map();
  env.HOUSEHOLDS = {
    idFromName: name => name,
    get(name) {
      if (!homes.has(name)) {
        const sql = new DatabaseSync(':memory:');
        t.after(() => sql.close());
        homes.set(name, { sql, object: new Household({ storage: storage(sql) }, env) });
      }
      return homes.get(name).object;
    },
  };
  const send = (path, { cookie, body, form } = {}) => worker.fetch(new Request(host + path, {
    method: body || form ? 'POST' : 'GET',
    headers: {
      Origin: host, ...(cookie ? { Cookie: cookie } : { Authorization: basic }),
      'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
    },
    body: form ? new URLSearchParams(form).toString() : body && JSON.stringify(body),
  }), env);
  const json = async (path, options) => {
    const response = await send(path, options);
    assert.equal(response.status, 200, path + ' ' + response.status);
    return response.json();
  };
  async function join(name, shared) {
    const { url } = await json('/api/invites', { body: { name, shared } });
    const token = new URLSearchParams(new URL(url).hash.slice(1)).get('t');
    const response = await send('/invite', { form: { token, password: 'a-long-password', repeat: 'a-long-password' } });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie()[0].split(';')[0];
  }
  return { main, env, homes, send, json, join };
}

const names = state => state.inventory.flatMap(section => section.items).map(item => item.name);
const add = (json, cookie, name) => json('/api/op', { cookie, body: { op: 'inv.add', name } });

test('a new person starts with an empty kitchen and never touches ours', async t => {
  const { main, homes, json, join, send } = fixture(t);
  await add(json, undefined, 'شیر');
  await json('/api/op', { body: { op: 'purchase.import', purchase: { date: '2026-12-01', store: 'Migros', items: [{ name: 'پنیر', amountCents: 450 }] } } });
  const dump = () => JSON.stringify(tables.map(table => main.prepare(`SELECT * FROM ${table}`).all()));
  const before = dump();

  const sara = await join('سارا');
  const reza = await join('رضا', false);
  assert.deepEqual(names(await json('/api/state', { cookie: sara })), []);
  assert.deepEqual((await json('/api/expenses?month=2026-12', { cookie: sara })).transactions, []);
  await add(json, sara, 'تخم‌مرغ');
  await json('/api/op', { cookie: sara, body: { op: 'purchase.import', purchase: { date: '2026-12-02', store: 'Coop', items: [{ name: 'کره', amountCents: 300 }] } } });
  await json('/api/op', { cookie: sara, body: { op: 'recipe.favorite', name: 'r/1', favorite: true } });

  assert.deepEqual(names(await json('/api/state', { cookie: sara })).sort(), ['تخم‌مرغ', 'کره'].sort());
  assert.equal((await json('/api/expenses?month=2026-12', { cookie: sara })).transactions.length, 1);
  assert.equal((await json('/api/recipes', { cookie: sara }))[0].favorite, true);
  assert.deepEqual(names(await json('/api/state', { cookie: reza })), []);
  assert.equal((await json('/api/recipes', { cookie: reza }))[0].favorite, false);
  assert.equal(dump(), before);
  assert.deepEqual(names(await json('/api/state')).sort(), ['شیر', 'پنیر'].sort());
  assert.equal(homes.size, 2);

  assert.equal((await send('/api/members', { cookie: sara })).status, 403);
  // This server has no bot, so there is nothing to connect anywhere.
  assert.equal((await send('/api/telegram', { cookie: sara })).status, 404);
});

test('sharing our kitchen has to be asked for, and an account without a kitchen opens none', async t => {
  const { main, homes, json, join, send } = fixture(t);
  await add(json, undefined, 'شیر');
  const partner = await join('همسر', true);
  assert.deepEqual(names(await json('/api/state', { cookie: partner })), ['شیر']);
  assert.equal(homes.size, 0);
  assert.deepEqual((await json('/api/members')).members.map(row => row.shared), [true]);
  main.exec('UPDATE users SET household = NULL');
  assert.equal((await send('/api/state', { cookie: partner })).status, 503);
  assert.equal((await send('/api/op', { cookie: partner, body: { op: 'inv.add', name: 'نان' } })).status, 503);
  assert.equal((await send('/api/invites', { body: { name: 'مدیر', role: 'admin' } })).status, 400);
});

test('a retried purchase is saved once and a failed batch leaves nothing behind', async t => {
  const { homes, json, join, send } = fixture(t);
  const cookie = await join('سارا');
  const purchase = { receiptId: 'one', date: '2026-12-02', store: 'Coop', items: [{ name: 'کره', amountCents: 300 }] };
  for (let i = 0; i < 2; i++) await json('/api/op', { cookie, body: { op: 'purchase.import', purchase } });
  const [{ sql }] = homes.values();
  assert.equal(sql.prepare('SELECT count(*) AS n FROM v2_expenses').get().n, 1);
  const spent = { op: 'expense.add', date: '2026-12-03', store: 'Coop', category: 'خوراک', item: 'نان', amountCents: 200 };
  const { result } = await json('/api/op', { cookie, body: spent });
  await json('/api/op', { cookie, body: { op: 'expense.remove', id: result.id } });
  assert.equal(sql.prepare('SELECT count(*) AS n FROM v2_expenses').get().n, 1);
  assert.equal((await send('/api/op', { cookie, body: { op: 'inv.nope' } })).status, 400);
});

test('a separate kitchen has the same tables as the original one', async t => {
  const { main, homes, json, join } = fixture(t);
  await json('/api/state', { cookie: await join('سارا') });
  const [{ sql }] = homes.values();
  const shape = db => tables.map(table => db.prepare(`PRAGMA table_info(${table})`).all().map(({ name, type, pk }) => [name, type, pk]));
  assert.deepEqual(shape(sql), shape(main));
});

const secret = 'test-only-webhook-secret-0123456789';

// The kitchen with its bot switched on, and Telegram itself stubbed out.
function botFixture(t) {
  const kit = fixture(t);
  Object.assign(kit.env, {
    KITCHEN_TELEGRAM_WEBHOOK_SECRET: secret,
    KITCHEN_TELEGRAM_BOT_USERNAME: 'kitchen_test_bot',
    KITCHEN_TELEGRAM_BOT_TOKEN: '123456:abcdefghijklmnopqrstuvwxyz',
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, result: {} });
  t.after(() => { globalThis.fetch = original; });
  let messages = 0;
  kit.say = async (chat, text) => {
    const message = { message_id: ++messages, chat: { id: chat, type: 'private' }, from: { id: chat }, text };
    const response = await worker.fetch(new Request(host + '/api/telegram/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
      body: JSON.stringify({ update_id: messages, message }),
    }), kit.env);
    assert.ok(response.ok, 'webhook ' + response.status);
    assert.equal(response.headers.get('X-Kitchen-Chat'), null);
    return response.status === 204 ? '' : (await response.json()).text;
  };
  kit.connect = async (chat, cookie) => {
    const { url } = await kit.json('/api/telegram/link', { cookie, body: {} });
    return kit.say(chat, '/start ' + new URL(url).searchParams.get('start'));
  };
  kit.routes = () => kit.main.prepare('SELECT chat_id FROM telegram_routes ORDER BY chat_id').all().map(row => row.chat_id);
  return kit;
}

test('each account connects its own Telegram to its own kitchen', async t => {
  const { json, join, say, connect, routes } = botFixture(t);
  const sara = await join('سارا');
  const reza = await join('رضا');
  for (const cookie of [undefined, sara, reza]) await add(json, cookie, 'خامه');

  assert.match(await connect(111), /متصل شد/);
  assert.match(await connect(222, sara), /متصل شد/);
  assert.match(await connect(333, reza), /متصل شد/);
  assert.deepEqual(routes(), [222, 333]);
  assert.equal((await json('/api/telegram', { cookie: sara })).linked, true);

  await say(222, 'خامه تمام شد');
  assert.deepEqual(names(await json('/api/state', { cookie: sara })), []);
  assert.deepEqual(names(await json('/api/state', { cookie: reza })), ['خامه']);
  assert.deepEqual(names(await json('/api/state')), ['خامه']);
  await say(111, 'خامه تمام شد');
  assert.deepEqual(names(await json('/api/state')), []);
  assert.deepEqual(names(await json('/api/state', { cookie: reza })), ['خامه']);
});

test('a chat serves one account, and only a link from that account connects it', async t => {
  const { main, homes, json, join, send, say, connect, routes } = botFixture(t);
  const sara = await join('سارا');
  await connect(111);
  const { url } = await json('/api/telegram/link', { cookie: sara, body: {} });
  const code = new URL(url).searchParams.get('start');
  assert.equal(code.length, 64);

  // The home's own chat cannot be moved to another account by a link.
  assert.match(await say(111, '/start ' + code), /حساب دیگری/);
  // A guessed code, or one for a kitchen nobody has, connects nothing.
  assert.match(await say(222, '/start ' + code.slice(0, 32) + 'f'.repeat(32)), /سایت آشپزخانه/);
  assert.match(await say(222, '/start ' + 'a'.repeat(64)), /سایت آشپزخانه/);
  assert.equal(homes.size, 1);
  assert.equal(await say(222, 'خامه تمام شد'), '');
  assert.deepEqual(routes(), []);

  assert.match(await say(222, '/start ' + code), /متصل شد/);
  // The code is spent.
  assert.equal(await say(333, '/start ' + code), '');
  assert.deepEqual(routes(), [222]);

  assert.equal((await send('/api/telegram/unlink', { cookie: sara, body: {} })).status, 200);
  assert.deepEqual(routes(), []);
  assert.equal((await json('/api/telegram', { cookie: sara })).linked, false);

  await connect(222, sara);
  const [{ id }] = (await json('/api/members')).members;
  await json('/api/members/remove', { body: { id } });
  assert.deepEqual(routes(), []);
  assert.equal(await say(222, 'خامه تمام شد'), '');
  const [{ sql }] = homes.values();
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_pairing').get().n, 0);
  assert.equal(main.prepare('SELECT chat_id FROM telegram_pairing').get().chat_id, 111);
});

test('a separate kitchen has the same Telegram tables as the original one', t => {
  const { main, env, homes } = fixture(t);
  env.HOUSEHOLDS.get('one');
  const columns = (db, table) => db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map(row => row.name).sort();
  const tables = main.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'telegram_%' AND name != 'telegram_routes'").all();
  assert.equal(tables.length, 9);
  for (const { name } of tables) assert.deepEqual(columns(homes.get('one').sql, name), columns(main, name), name);
});

test('a photo reader without the right token gets nothing from a separate kitchen', async t => {
  const { env, main, json, join } = botFixture(t);
  const sara = await join('سارا');
  await add(json, sara, 'خامه');
  const { household } = main.prepare('SELECT household FROM users').get();
  for (const path of ['/api/state', '/api/telegram', '/api/telegram/reader-photo']) {
    const response = await worker.fetch(new Request(host + path, {
      headers: { 'X-Kitchen-Home': household, 'X-Kitchen-Scan': 'a'.repeat(32), 'X-Kitchen-Kind': 'user' },
    }), env);
    assert.equal(response.status, 404, path);
  }
});

