import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { importPurchase } from '../purchases/worker.mjs';
import worker from '../worker/index.mjs';
import { readKitchen } from '../worker/kitchen.mjs';
import { telegramApi, telegramWebhook } from '../worker/telegram.mjs';

const base = 'https://kitchen.invalid/api/telegram';
const chat = 123456;
const secret = 'a'.repeat(40);
const image = { file_id: 'large-photo', file_unique_id: 'photo-A', file_size: 1200 };
const photo = { photo: [{ file_id: 'thumb', file_unique_id: 'small' }, image] };

function fixture(t, pinned = false) {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected fetch'); });
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const migration of ['0001_kitchen_state', '0002_expenses', '0004_purchase_imports', '0007_monthly_budgets', '0008_telegram','0009_telegram_drafts','0010_telegram_actions','0011_telegram_scans','0012_telegram_audio_jobs','0013_telegram_voice_status','0016_telegram_purpose','0019_telegram_waiting']) {
    sql.exec(readFileSync(new URL(`../drizzle/${migration}.sql`, import.meta.url), 'utf8'));
  }
  // Run the actual Worker SQL, including the atomic D1 batches and filtered inbox reads.
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      function bind(...args) {
        const all = () => ({ results: stmt.all(...args) });
        return {
          first: () => stmt.get(...args) ?? null, all,
          run: () => stmt.columns().length ? all() : { meta: stmt.run(...args), results: [] },
        };
      }
      return { ...bind(), bind };
    },
    batch(statements) {
      sql.exec('BEGIN');
      try {
        const result = statements.map(stmt => stmt.run());
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = {
    DB, KITCHEN_STANDALONE: '1', KITCHEN_ACCESS_PASSWORD: 'unit-test-password-only',
    KITCHEN_TELEGRAM_WEBHOOK_SECRET: secret, KITCHEN_TELEGRAM_BOT_USERNAME: 'KitchenTestBot',
    KITCHEN_TELEGRAM_BOT_TOKEN: '12345:' + 'T'.repeat(30),
    KITCHEN_TELEGRAM_CHAT_ID: pinned ? String(chat) : undefined,
  };
  sql.prepare("INSERT INTO telegram_settings VALUES (?, 'en')").run(chat);
  function api(action = '', body) {
    const url = new URL(base + action);
    const request = new Request(url, { method: body ? 'POST' : 'GET' });
    return telegramApi(request, env, url, () => body);
  }
  async function status() {
    const res = await api();
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    return res.json();
  }
  async function link() {
    const res = await api('/link', {});
    const url = new URL((await res.json()).url);
    assert.equal(url.origin + url.pathname, 'https://t.me/KitchenTestBot');
    const code = url.searchParams.get('start');
    assert.match(code, /^[a-f0-9]{32}$/);
    return { text: '/start ' + code };
  }
  function send(message, id = chat, ctx) {
    const request = new Request(base + '/webhook', {
      method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
    });
    return telegramWebhook(request, env, () => ({
      message: { chat: { type: 'private', id }, from: { id }, ...message },
    }), ctx);
  }
  function tap(data, ctx, id = chat) {
    const request = new Request(base + '/webhook', {
      method:'POST', headers:{'X-Telegram-Bot-Api-Secret-Token':secret},
    });
    return telegramWebhook(request,env,()=>({ callback_query: { id:'test', data, from:{id},
      message:{chat:{type:'private',id}, message_id:33} } }),ctx);
  }
  return { env, sql, api, link, send, status, network, tap };
}

test('Telegram household routes require login and webhook secrets are verified before reading the update', async t => {
  const { env, network } = fixture(t);
  for (const path of ['', '/photo?id=test', '/link', '/unlink', '/dismiss']) {
    const method = path && !path.startsWith('/photo') ? 'POST' : 'GET';
    assert.equal((await worker.fetch(new Request(base + path, { method }), env)).status, 401);
  }
  const rejected = new Request(base + '/link', {
    method: 'POST', headers: {
      Origin: 'https://other.invalid', 'Content-Type': 'application/json',
      Authorization: 'Basic ' + btoa('kitchen:' + env.KITCHEN_ACCESS_PASSWORD),
    }, body: '{}',
  });
  assert.equal((await worker.fetch(rejected, env)).status, 403);
  const neverRead = () => assert.fail('A rejected webhook must not read its body');
  const url = base + '/webhook';
  for (const supplied of ['', 'x', 'b'.repeat(40)]) {
    const req = new Request(url, { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': supplied } });
    assert.equal((await telegramWebhook(req, env, neverRead)).status, 403);
  }
  assert.equal((await telegramWebhook(new Request(url), env, neverRead)).status, 405);
  env.KITCHEN_STANDALONE = '0';
  assert.equal((await telegramWebhook(new Request(url), env, neverRead)).status, 404);
  assert.equal((await worker.fetch(new Request(base), env)).status, 404);
  assert.equal(network.mock.callCount(), 0);
});

test('only a private human chat can redeem the newest unexpired link, exactly once', async t => {
  const { api, status, env, sql, link, send } = fixture(t);
  assert.deepEqual(await status(), { enabled: true, linked: false, canUnlink: true, bot: env.KITCHEN_TELEGRAM_BOT_USERNAME, receipts: [] });
  const expired = await link();
  sql.exec('UPDATE telegram_pairing SET expires_at = 0');
  await send(expired);
  const superseded = await link();
  const code = await link();
  await send(superseded);
  const stored = sql.prepare('SELECT code_hash FROM telegram_pairing').get().code_hash;
  assert.notEqual(stored, code.text.slice(7));
  for (const override of [{ chat: { type: 'group', id: chat } }, { from: { id: chat + 1 } }, { from: { id: chat, is_bot: true } }]) {
    assert.equal((await send({ ...code, ...override })).status, 204);
  }
  assert.equal((await status()).linked, false);
  const winner = await send(code);
  assert.equal((await winner.json()).chat_id, chat);
  assert.equal((await status()).linked, true);
  const row = sql.prepare('SELECT * FROM telegram_pairing').get();
  assert.equal(row.chat_id, chat);
  assert.equal(row.code_hash, null);
  assert.equal(row.expires_at, null);
  assert.equal((await send(code, chat + 1)).status, 204);
  assert.equal((await send(photo, chat + 1)).status, 204);
  assert.equal((await api('/link', {})).status, 404);
  assert.deepEqual((await status()).receipts, []);
});

test('photo retries share one pending entry, and a confirmed import prevents charging or queuing again', async t => {
  const { api, send, status, sql, network, env } = fixture(t, true);
  assert.equal((await status()).canUnlink, false);
  assert.equal((await api('/unlink', {})).status, 404);
  const responses = await Promise.all([send(photo), send({ photo: [{ ...image, file_id: 'new-file-id' }] })]);
  const replies = await Promise.all(responses.map(res => res.json()));
  assert.equal(replies.filter(item => /ready for review/.test(item.text)).length, 1);
  assert.equal(replies.filter(item => /waiting for review/.test(item.text)).length, 1);
  const pending = (await status()).receipts;
  assert.equal(pending.length, 1);
  const [{ id, createdAt }] = pending;
  for (const reply of replies) {
    assert.equal(reply.reply_markup.inline_keyboard[0][0].callback_data, 'review:' + id.slice(0,32));
  }
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.ok(Number.isFinite(Date.parse(createdAt)));
  assert.deepEqual(pending, [{ id, createdAt }]);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM v2_expenses').get().n, 0);
  const receipt = { date: '2026-12-21', store: 'Coop', receiptId: 'telegram:' + id, items: [{ name: 'Milk', amount: 2.45 }] };
  assert.equal((await importPurchase(env.DB, receipt)).duplicate, false);
  assert.equal((await importPurchase(env.DB, receipt)).duplicate, true);
  await assert.rejects(api('/photo?id=' + id), { status: 404 });
  assert.deepEqual((await status()).receipts, []);
  assert.match((await (await send(photo)).json()).text, /Already recorded/);
  assert.deepEqual((await status()).receipts, []);
  assert.equal(sql.prepare('SELECT SUM(amount_cents) AS cents FROM v2_expenses').get().cents, 245);
  assert.equal(network.mock.callCount(), 0);
});

test('each photo opens its own review even when several receipts are queued', async t => {
  const { send, status } = fixture(t, true);
  const links = [];
  for (const file_unique_id of ['first', 'second', 'third']) {
    const reply = await (await send({ photo: [{ ...image, file_unique_id }] })).json();
    links.push(reply.reply_markup.inline_keyboard[0][0].callback_data);
  }
  assert.equal(new Set(links).size, 3);
  assert.deepEqual(links.sort(), (await status()).receipts.map(({ id }) => 'review:' + id.slice(0,32)).sort());
});

test('a full queue preserves pending photos and accepts new photos after expired entries are removed', async t => {
  const { send, status, sql, network } = fixture(t, true);
  const upload = index => send({ photo: [{ ...image, file_unique_id: 'receipt-' + index }] });
  for (let index = 0; index < 50; index++) await upload(index);
  const full = await (await upload(50)).json();
  assert.match(full.text, /pending receipts first/);
  assert.equal(full.reply_markup.inline_keyboard[0][0].callback_data, 'nav:receipt');
  assert.match((await (await upload(0)).json()).text, /waiting for review/);
  const { receipts } = await status();
  assert.equal(receipts.length, 50);
  sql.prepare('UPDATE telegram_receipts SET expires_at = 0 WHERE id = ?').run(receipts[0].id);
  assert.equal((await status()).receipts.length, 49);
  assert.match((await (await upload(50)).json()).text, /ready for review/);
  assert.equal((await status()).receipts.length, 50);
  assert.equal(network.mock.callCount(), 0);
});

test('the household proxy fetches the largest image and returns only private JPEG bytes', async t => {
  const { send, status, api, env, network } = fixture(t, true);
  await send(photo);
  const [{ id }] = (await status()).receipts;
  const bytes = Uint8Array.of(255, 216, 255, 224, 255, 217);
  const path = 'photos/receipt-1.jpg';
  network.mock.mockImplementation(async url => url.endsWith('/getFile')
    ? Response.json({ ok: true, result: { file_path: path, file_size: bytes.length } })
    : new Response(bytes));
  const res = await api('/photo?id=' + id);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('cache-control'), /private, no-store/);
  assert.equal(res.headers.has('location'), false);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  const calls = network.mock.calls.map(call => call.arguments);
  assert.equal(calls.length, 2);
  const token = env.KITCHEN_TELEGRAM_BOT_TOKEN;
  assert.equal(calls[0][0], 'https://api.telegram.org/bot' + token + '/getFile');
  assert.equal(calls[0][1].method, 'POST');
  assert.deepEqual(JSON.parse(calls[0][1].body), { file_id: image.file_id });
  assert.equal(calls[1][0], 'https://api.telegram.org/file/bot' + token + '/' + path);
  assert.ok(calls.every(([, init]) => init.redirect === 'manual'));
  assert.equal((await status()).receipts.length, 1);
});

test('malformed photos, expired or foreign receipts and invalid file metadata are rejected', async t => {
  const { send, status, api, network, sql, env } = fixture(t, true);
  for (const message of [{ document: { ...image, mime_type: 'text/plain' } }, { photo: [{ ...image, file_size: 16 * 1024 ** 2 }] }]) {
    assert.match((await (await send(message)).json()).text, /Send a photo/);
  }
  assert.deepEqual((await status()).receipts, []);
  await send({ document: { ...image, mime_type: 'image/jpeg' } });
  const [{ id }] = (await status()).receipts;
  const read = () => api('/photo?id=' + id);
  await assert.rejects(api('/photo?id=bad'), { status: 400 });
  env.KITCHEN_TELEGRAM_CHAT_ID = String(chat + 1);
  await assert.rejects(read(), { status: 404 });
  await api('/dismiss', { id });
  assert.deepEqual((await status()).receipts, []);
  env.KITCHEN_TELEGRAM_CHAT_ID = String(chat);
  assert.equal((await status()).receipts.length, 1);
  assert.equal(network.mock.callCount(), 0);
  network.mock.mockImplementation(async () => Response.json({ result: { file_path: 'https://other.invalid/file.jpg' } }));
  await assert.rejects(read(), { status: 502 });
  assert.equal(network.mock.callCount(), 1);
  network.mock.mockImplementation(async url => url.endsWith('/getFile')
    ? Response.json({ result: { file_path: 'documents/file.jpeg' } }) : new Response('<html>'));
  await assert.rejects(read(), { status: 502 });
  sql.exec('UPDATE telegram_receipts SET expires_at = 0');
  await assert.rejects(read(), { status: 404 });
  assert.deepEqual((await status()).receipts, []);
  assert.equal(network.mock.callCount(), 3);
});

test('dismissing a photo only clears that entry, unlinking revokes access and clears pending photos', async t => {
  const { api, send, link, status, network } = fixture(t);
  const code = await link();
  await send(code);
  await send(photo);
  const [{ id }] = (await status()).receipts;
  await send({ photo: [{ ...image, file_unique_id: 'photo-B' }] });
  await assert.rejects(api('/dismiss', { id: 'bad' }), { status: 400 });
  assert.deepEqual(await (await api('/dismiss', { id })).json(), { ok: true });
  const pending = (await status()).receipts;
  assert.equal(pending.length, 1);
  assert.notEqual(pending[0].id, id);
  assert.equal((await api('/unlink', {})).status, 200);
  assert.equal((await send(photo)).status, 204);
  await send(code);
  assert.equal((await status()).linked, false);
  await send(await link());
  assert.deepEqual((await status()).receipts, []);
  await assert.rejects(api('/photo?id=' + pending[0].id), { status: 404 });
  assert.equal(network.mock.callCount(), 0);
});

test('the bottom menu remembers language selection and does not treat the price prompt reply as a finished item', async t=>{
  const {send,tap,sql,env}=fixture(t,true);
  sql.exec('DELETE FROM telegram_settings');
  const first=await(await send({text:'منو',message_id:1})).json();
  assert.ok(first.reply_markup.keyboard.flat().some(b=>b.text==='✅ تمام شد'));
  assert.equal(first.reply_markup.inline_keyboard,undefined);
  assert.equal(first.reply_markup.is_persistent,true);
  assert.equal((await tap('nav:en',undefined,chat+1)).status,204);
  const switched=await(await send({text:'🌐 English'})).json();
  assert.equal(switched.method,'sendMessage');
  assert.ok(switched.reply_markup.keyboard.flat().some(b=>b.text==='➕ Add'));
  assert.match(switched.text,/JSON/);
  assert.equal(sql.prepare('SELECT language FROM telegram_settings WHERE owner_id=?').get(chat).language,'en');
  // Looking things up is one tap on the keyboard, with no menu to find first.
  for (const [text, title] of [['🛒 Shopping', /Shopping list/], ['🥫 Pantry', /Pantry stock/]]) {
    assert.ok(switched.reply_markup.keyboard.flat().some(b=>b.text===text), text);
    assert.match((await(await send({text})).json()).text, title);
  }
  const more=await(await send({text:'📋 More'})).json();
  const priceButton = more.reply_markup.inline_keyboard.flat().find(button=>button.text.includes('Prices'));
  const prompt=await(await tap(priceButton.callback_data)).json();
  assert.ok(prompt.reply_markup.keyboard);
  const price=await(await send({message_id:30,text:'شیر',reply_to_message:{from:{is_bot:true,id:12345},text:prompt.text}})).json();
  assert.match(price.text,/price|matching/i);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM kitchen_state').get().n,0);
  assert.equal((await tap('nav:fa')).status,200);
  assert.match((await(await send({text:'/start'})).json()).text,/تمام شد/);
});

test('an in-chat pantry list waits for a tap and saves only inventory',async t=>{
  const {send,tap,sql,status}=fixture(t,true);
  const draft=await(await send({text:'milk, rice, 3 apples',message_id:100})).json();
  assert.match(draft.text,/apples/i);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM kitchen_state').get().n,0);
  assert.deepEqual((await status()).receipts,[]);
  const button=draft.reply_markup.inline_keyboard.flat().find(b=>b.callback_data?.endsWith(':pantry'));
  await tap(button.callback_data);
  await tap(button.callback_data);
  assert.equal(JSON.parse(sql.prepare('SELECT payload FROM kitchen_state').get().payload).inventory.length,3);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM v2_expenses').get().n,0);
});

test('a receipt photo is read and offered in Telegram without a site visit or automatic expense',async t=>{
  const {send,tap,env,network,sql}=fixture(t,true);
  const pending=[], messages=[];
  const ctx={waitUntil:task=>pending.push(task)};
  env.BROWSER={quickAction:async()=>Response.json({success:true,result:'<pre id="scan-done">'+encodeURIComponent('Denner\nRice 2.35\nTotal CHF 2.35\n21.12.2026')+'</pre>'})};
  network.mock.mockImplementation(async (url,init)=>{
    if(url.endsWith('/sendMessage'))messages.push(JSON.parse(init.body));
    return Response.json({ok:true,result:true});
  });
  const ack = await(await send({...photo,message_id:55},chat,ctx)).json();
  assert.doesNotMatch(JSON.stringify(ack),/https:|workers\.dev/);
  await Promise.all(pending);
  assert.equal(messages.length,1);
  assert.match(messages[0].text,/2\.35/);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM v2_expenses').get().n,0);
  const button=messages[0].reply_markup.inline_keyboard.flat().find(b=>b.callback_data?.endsWith(':save'));
  await tap(button.callback_data);
  await tap(button.callback_data);
  assert.equal(sql.prepare('SELECT SUM(amount_cents) AS n FROM v2_expenses').get().n,235);
});

test('a Persian voice reply returns its transcript and editable buttons, saving only on tap', async t => {
  const { send, tap, env, sql, network } = fixture(t, true);
  const pending = [], messages = [];
  const ctx = { waitUntil: task => pending.push(task) };
  await tap('nav:fa');
  const prompt = await (await tap('nav:list')).json();
  network.mock.mockImplementation(async (url, init) => {
    if (url.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path:'voice/file_123.oga' } });
    if (url.endsWith('/voice/file_123.oga')) return new Response('OggS-sample');
    if (url.endsWith('/sendMessage')) messages.push(JSON.parse(init.body));
    return Response.json({ ok: true, result: true });
  });
  const transcript = 'یک لیتر شیر و نان';
  env.AI = { async run(name, body) {
    if (name.includes('whisper')) {
      assert.equal(body.language, 'fa');
      assert.equal(atob(body.audio), 'OggS-sample');
      return { text: transcript };
    }
    assert.equal(body.messages[1].content, transcript);
    return { response: JSON.stringify([{name:'شیر',heard:'شیر',quantity:'یک لیتر'}, {name:'نان',heard:'نان'}]) };
  } };
  const voice = { voice:{ file_id:'sample', duration:4 }, message_id:31,
    reply_to_message:{ from:{is_bot:true}, text:prompt.text } };
  assert.equal((await send(voice,chat+1,ctx)).status,204);
  assert.equal(network.mock.callCount(),0);
  const ack = await (await send(voice,chat,ctx)).json();
  assert.equal(ack.reply_parameters.message_id,31);
  assert.ok(ack.reply_markup.keyboard);
  await Promise.all(pending);
  assert.equal(messages.length,1);
  assert.equal(messages[0].chat_id,chat);
  assert.match(messages[0].text,/^🎙 موارد شنیده‌شده:\n• شیر · یک لیتر\n• نان$/);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM kitchen_state').get().n,0);
  const controls=messages[0].reply_markup.inline_keyboard.flat();
  assert.ok(controls.some(b=>b.callback_data?.endsWith(':paste')));
  assert.ok(!controls.some(b=>b.callback_data?.endsWith(':save')));
  await tap(controls.find(b=>b.callback_data?.endsWith(':pantry')).callback_data);
  assert.equal(JSON.parse(sql.prepare('SELECT payload FROM kitchen_state').get().payload).inventory.length,2);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM v2_expenses').get().n,0);
});

test('Persian absence statements never turn into a pantry addition and undo is inline',async t=>{
  const {send,tap,env,sql}=fixture(t,true);
  await tap('nav:fa');
  await importPurchase(env.DB,{store:'Coop',date:new Date().toISOString().slice(0,10),items:[{name:'شیر کامل',quantity:'1 L'}]});
  const state = () => JSON.parse(sql.prepare('SELECT payload FROM kitchen_state').get().payload);
  const result=await (await send({message_id:32,text:'شیر ندارم'})).json();
  assert.equal(state().inventory.length,0);
  assert.equal(state().shopping.length,1);
  const undo = result.reply_markup.inline_keyboard.flat().find(b => b.callback_data?.startsWith('undo:'));
  assert.ok(undo);
  await tap(undo.callback_data);
  assert.equal(state().inventory.length,1);
  assert.equal(state().shopping.length,0);
});

test('review offers manual in-chat correction if the scan binding is absent', async t=>{
  const {send,tap}=fixture(t,true);
  const ack = await(await send(photo)).json();
  const review=await(await tap(ack.reply_markup.inline_keyboard[0][0].callback_data)).json();
  assert.ok(review.reply_markup.inline_keyboard.flat().some(b=>b.callback_data?.endsWith(':paste')));
});

test('undo from an older menu confirms the current item and stale buttons cannot undo a later change', async t=>{
  const {send,tap,sql}=fixture(t,true);
  const state = () => JSON.parse(sql.prepare('SELECT payload FROM kitchen_state').get().payload);
  const undo = reply => reply.reply_markup.inline_keyboard.flat().find(b => b.callback_data?.startsWith('undo:'))?.callback_data;
  const first = await (await send({message_id:70,text:'+ milk'})).json();
  assert.equal(state().shopping.length,1);
  const confirm = await (await tap('nav:undo')).json();
  assert.match(confirm.text,/milk/i);
  assert.equal(state().shopping.length,1);
  assert.equal(undo(first),undo(confirm));
  await send({message_id:71,text:'+ rice'});
  await tap(undo(first));
  assert.equal(state().shopping.length,2);
  const latest = await (await tap('nav:undo')).json();
  assert.match(latest.text,/rice/i);
  await tap(undo(latest));
  assert.equal(state().shopping.length,1);
  await tap(undo(latest));
  assert.equal(state().shopping.length,1);
});

test('multi-item shopping and finished commands never open an add-to-pantry draft',async t=>{
  const {send,sql}=fixture(t,true);
  for(const [i,text] of ['out of milk and bread','شیر و نان تموم شد'].entries()) {
    const result=await(await send({text,message_id:56+i})).json();
    const [[first]]=result.reply_markup.inline_keyboard;
    assert.match(first.callback_data,/:finish$/);
  }
  assert.equal(sql.prepare('SELECT count(*) n FROM kitchen_state').get().n,0);
});

test('search page buttons retain the product and fit Telegram callback limits',async t=>{
  const {send,tap,env}=fixture(t,true);
  const items=[{name:'Rice'},...Array.from({length:23},(_,i)=>({name:'Milk',details:'Pack '+i}))];
  await importPurchase(env.DB,{store:'Coop',date:new Date().toISOString().slice(0,10),items});
  const view=await(await send({text:'stock شیر',message_id:23})).json();
  const next=view.reply_markup.inline_keyboard.flat().find(b=>b.text==='Next');
  assert.ok(next && Buffer.byteLength(next.callback_data)<=64);
  const result=await(await tap(next.callback_data)).json();
  assert.match(result.text,/Page 2 of 2/);
  assert.doesNotMatch(result.text,/Rice/);
  assert.match(result.text,/Pantry stock · 23/);
});

test('Telegram transcript replies produce a shopping draft without touching stock, and save once', async t => {
  const {send, tap, sql} = fixture(t,true);
  await tap('nav:fa');
  const prompt = await (await tap('nav:add')).json();
  assert.ok(prompt.reply_markup.keyboard);
  const retry = await (await send({message_id:221,text:'یک لیتر شیر دو تا تخم مرق سیب زمینی',reply_to_message:{
    from:{is_bot:true},text:prompt.text,
  }})).json();
  assert.match(retry.text,/• شیر · یک لیتر\n• تخم‌مرغ/);
  const controls = retry.reply_markup.inline_keyboard.flat();
  assert.deepEqual(controls.map(b=>b.callback_data.split(':').at(-1)),['pantry','shopping','paste','cancel']);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM kitchen_state').get().n,0);
  const data = controls.find(b=>b.callback_data?.endsWith(':shopping')).callback_data;
  await tap(data);
  await tap(data);
  const state = JSON.parse(sql.prepare('SELECT payload FROM kitchen_state').get().payload);
  assert.equal(state.inventory.length,0);
  assert.equal(state.shopping.length,3);
  assert.match(state.shopping.find(row=>row.text==='شیر').details,/یک لیتر/);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM v2_expenses').get().n,0);
});

test('direct dictated purchase text and multi-item plus shortcuts are recognizably shopping', async t=>{
  const {send}=fixture(t,true);
  for(const [i,text] of ['I need to buy rice bread','+ milk, rice','باید شیر و نان بخرم'].entries()){
    const draft=await(await send({message_id:235+i,text})).json();
    assert.ok(draft.reply_markup.inline_keyboard[0][0].callback_data.endsWith(':shopping'));
  }
});

test('a supported audio attachment receives a direct acknowledgement and an automatic shopping preview',async t=>{
  const {send,env,sql,network}=fixture(t,true);
  const pending=[], outbound=[];
  const ctx={waitUntil:task=>pending.push(task)};
  env.AI={run:async name=>name.includes('whisper')
    ? {text:'I need to buy two eggs and bread'}
    : {response:[{heard:'eggs',name:'eggs',quantity:'two'},{heard:'bread',name:'bread'}]}};
  network.mock.mockImplementation(async (url,init)=>{
    if(url.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'music/file_24.mp3'}});
    if(url.endsWith('/music/file_24.mp3'))return new Response('fake mp3 data');
    if(url.endsWith('/sendMessage')) {
      outbound.push(JSON.parse(init.body));
      return Response.json({ok:true,result:true});
    }
    throw Error('Unexpected Telegram call');
  });
  const response=await send({audio:{duration:4,file_id:'audio'}, message_id:42},chat,ctx);
  assert.equal(response.status,200);
  assert.match((await response.json()).text,/Listening/);
  await Promise.all(pending);
  assert.equal(outbound.length,1);
  assert.match(outbound[0].text,/I heard/);
  assert.ok(outbound[0].reply_markup.inline_keyboard[0][0].callback_data.endsWith(':shopping'));
  assert.equal(sql.prepare('SELECT count(*) AS n FROM kitchen_state').get().n,0);
});

test('a text transcript returns the editable preview directly in its Telegram webhook reply', async t => {
  const { send, env, sql, network } = fixture(t, true);
  env.AI = {run:async () => ({response:[{heard:'milk',name:'Milk'}, {heard:'bread',name:'Bread'}]})};
  const ctx = {waitUntil: () => {}};
  const result = await (await send({message_id:300,text:'milk, bread'},chat,ctx)).json();
  assert.match(result.text,/What should I do with these\?\n• Milk\n• Bread/);
  assert.ok(result.reply_markup.inline_keyboard.flat().some(b=>b.callback_data?.endsWith(':pantry')));
  assert.equal(result.reply_parameters.message_id,300);
  assert.equal(network.mock.callCount(),0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_drafts').get().n,1);
});

test('a voice note queued before dispatch survives an interrupted request and retries from its preview', async t => {
  const { send, env, network, sql } = fixture(t, true);
  env.KITCHEN_ORIGIN = new URL(base).origin;
  let transcriptions = 0;
  env.AI = {run:async name => {
    if (name.includes('whisper')) {
      transcriptions++;
      return {text:'milk and bread'};
    }
    return {response:[{heard:'milk',name:'Milk'}, {heard:'bread',name:'Bread'}]};
  }};
  const messages = [];
  network.mock.mockImplementation(async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url.endsWith('/getFile')) return Response.json({ok:true,result:{file_path:'voice/file_32.oga'}});
    if (url.endsWith('/voice/file_32.oga')) return new Response('OggS');
    if (url.endsWith('/sendMessage')) {
      messages.push(JSON.parse(init.body));
      return messages.length === 1 ? new Response(null,{status:503}) : Response.json({ok:true,result:true});
    }
    throw Error('Unexpected Telegram request');
  });
  const pending = [];
  const ack = await (await send({voice:{file_id:'queued-voice',duration:7},message_id:301},chat,{waitUntil:task=>pending.push(task)})).json();
  assert.match(ack.text,/Listening/);
  assert.equal(ack.reply_parameters.message_id,301);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_scans').get().n,1);
  await Promise.all(pending);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_drafts').get().n,1);
  assert.equal(messages.length,1);
  sql.exec('UPDATE telegram_scans SET lease_until=0');
  await worker.scheduled(null,env);
  assert.equal(messages.length,2);
  assert.match(messages[1].text,/I heard/);
  assert.equal(messages[1].reply_parameters.message_id,301);
  assert.equal(transcriptions,1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_scans').get().n,0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM kitchen_state').get().n,0);
});

test('a temporary Telegram voice download failure retries from the saved file reference', async t => {
  const {send, env, network, sql} = fixture(t, true);
  env.KITCHEN_ORIGIN = new URL(base).origin;
  let downloads = 0;
  const replies = [];
  env.AI = {run:async model => model.includes('whisper')
    ? {text:'milk bread'}
    : {response:[{heard:'milk',name:'Milk'}, {heard:'bread',name:'Bread'}]}};
  network.mock.mockImplementation(async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url.endsWith('/getFile')) {
      return ++downloads === 1 ? new Response(null, {status:503})
        : Response.json({ok:true, result:{file_path:'voice/file_41.oga'}});
    }
    if (url.endsWith('/voice/file_41.oga')) return new Response('OggS');
    assert.ok(url.endsWith('/sendMessage'));
    replies.push(JSON.parse(init.body));
    return Response.json({ok:true, result:true});
  });
  const pending = [];
  await send({voice:{file_id:'transient-audio', duration:4}, message_id:303}, chat, {waitUntil:task=>pending.push(task)});
  await Promise.all(pending);
  assert.equal(downloads, 1);
  assert.equal(replies.length, 0);
  assert.equal(sql.prepare('SELECT audio_file_id FROM telegram_scans').get().audio_file_id, 'transient-audio');
  sql.exec('UPDATE telegram_scans SET lease_until=0');
  await worker.scheduled(null, env);
  assert.equal(downloads, 2);
  assert.equal(replies.length, 1);
  assert.match(replies[0].text, /I heard/);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_scans').get().n, 0);
});

test('voice keeps the transcript when no items can be inferred and offers an editable list', async t => {
  const {send, tap, env, network, sql} = fixture(t, true);
  env.AI = {run:async model => model.includes('whisper') ? {text:'No milk or eggs.'} : {response:[]}};
  const messages = [];
  network.mock.mockImplementation(async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url.endsWith('/getFile')) return Response.json({ok:true, result:{file_path:'new audio folder/clip 9.telegram'}});
    if (url.endsWith('/new%20audio%20folder/clip%209.telegram')) return new Response('OggS');
    if (url.endsWith('/sendMessage')) {
      messages.push(JSON.parse(init.body));
      return Response.json({ok:true, result:true});
    }
    assert.fail('Unexpected Telegram transfer');
  });
  const jobs = [];
  await send({voice:{file_id:'unrecognized-list-audio', duration:3}, message_id:308}, chat, {
    waitUntil:job=>jobs.push(job),
  });
  await Promise.all(jobs);
  const [review] = messages;
  assert.match(review.text, /No milk or eggs\./);
  assert.match(review.text, /found no items/);
  const buttons = review.reply_markup.inline_keyboard.flat();
  assert.ok(!buttons.some(button=>button.callback_data?.endsWith(':pantry')));
  assert.equal(sql.prepare('SELECT stage FROM telegram_voice_status').get().stage, 'items');
  assert.equal(sql.prepare('SELECT count(*) AS n FROM telegram_scans').get().n,0);
  const data = buttons.find(button=>button.callback_data?.endsWith(':paste')).callback_data;
  assert.equal(buttons.find(button=>button.copy_text)?.copy_text.text, 'No milk or eggs.');
  const prompt = await (await tap(data)).json();
  assert.equal(prefilled(prompt), prompt.text.slice(prompt.entities[0].offset, prompt.entities[0].offset + prompt.entities[0].length));
  assert.match(prompt.text,/No milk or eggs\./);
  const block = prompt.entities.find(entity=>entity.type==='pre');
  assert.equal(prompt.text.slice(block.offset, block.offset+block.length),'No milk or eggs.');
  const listed = await (await send({text:'bread\nrice'})).json();
  assert.match(listed.text, /Bread[\s\S]+Rice/);
  assert.ok(listed.reply_markup.inline_keyboard.flat().some(button=>button.callback_data?.endsWith(':pantry')));
  assert.equal(sql.prepare('SELECT count(*) AS n FROM kitchen_state').get().n,0);
});

const count = (sql, table) => sql.prepare('SELECT count(*) AS n FROM ' + table).get().n;
const kitchenOf = sql => {
  const row = sql.prepare('SELECT revision, payload FROM kitchen_state').get();
  return { revision: row.revision, ...JSON.parse(row.payload) };
};
const press = (view, action) => view.reply_markup.inline_keyboard.flat()
  .find(b => b.callback_data?.endsWith(':' + action) || action === 'undo' && b.callback_data?.startsWith('undo:'))?.callback_data;
async function stocked(env, names = ['Milk']) {
  await importPurchase(env.DB, { store: 'Coop', date: new Date().toISOString().slice(0, 10),
    items: names.map((name, i) => ({ name, details: 'Brand ' + i })) });
}

test('a bare product name only asks what to do', async t => {
  const { send, tap, env, sql } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env);
  const before = kitchenOf(sql);
  const card = await (await send({ message_id: 40, text: 'شیر' })).json();
  assert.equal(card.text, 'شیر چه کنم؟');
  assert.deepEqual(card.reply_markup.inline_keyboard.map(row => row.map(b => b.text)),
    [['✅ تمام شد', '🥫 موجودی', '🛒 لیست خرید'], ['✏️ اصلاح', 'لغو']]);
  assert.deepEqual(kitchenOf(sql), before);
  assert.equal(count(sql, 'telegram_actions'), 0);
});

test('each card button writes exactly once, and a stale tap leaves the result alone', async t => {
  for (const action of ['shopping', 'pantry', 'finish', 'cancel']) {
    const { send, tap, env, sql } = fixture(t, true);
    await tap('nav:fa');
    await stocked(env);
    const card = await (await send({ message_id: 41, text: 'شیر' })).json();
    const before = kitchenOf(sql);
    const results = [];
    for (const data of [press(card, action), press(card, action), press(card, 'finish')]) {
      results.push(await (await tap(data)).json());
    }
    assert.equal(results[0].method, 'editMessageText', action);
    assert.ok(results.slice(1).every(r => r.method === 'answerCallbackQuery'), action);
    const after = kitchenOf(sql);
    assert.equal(after.revision, before.revision + (action === 'cancel' ? 0 : 1), action);
    assert.equal(count(sql, 'telegram_receipts'), 0);
    if (action === 'shopping') {
      assert.equal(results[0].text, '🛒 به لیست خرید اضافه شد: شیر\n📦 از موجودی برداشته شد: شیر');
      assert.deepEqual(after.inventory, []);
    }
    if (action === 'cancel') assert.equal(results[0].text, 'چیزی ثبت نشد.');
    if (action === 'pantry') {
      assert.equal(results[0].text, '🥫 به موجودی اضافه شد: شیر');
      assert.equal(press(results[0], 'undo'), undefined);
      assert.equal(after.inventory.length, 2);
    }
    if (action === 'finish') {
      assert.equal(after.inventory.length, 0);
      assert.deepEqual(after.shopping.map(row => [row.text, row.details ?? '']), [['شیر', '']]);
    }
    if (action === 'shopping' || action === 'finish') {
      const undone = await (await tap(press(results[0], 'undo'))).json();
      assert.equal(undone.method, 'editMessageText');
      await tap(press(results[0], 'undo'));
      const restored = kitchenOf(sql);
      assert.equal(restored.revision, after.revision + 1);
      assert.deepEqual([restored.inventory, restored.shopping], [before.inventory, before.shopping]);
    }
  }
});

test('a spoken finish shows the product and waits for the tap', async t => {
  const { send, tap, env, sql, network } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env, ['Milk', 'Bread']);
  const messages = [], pending = [];
  network.mock.mockImplementation(async (url, init) => {
    if (url.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path: 'voice/a.oga' } });
    if (url.endsWith('/voice/a.oga')) return new Response('OggS');
    if (url.endsWith('/sendMessage')) messages.push(JSON.parse(init.body));
    return Response.json({ ok: true, result: true });
  });
  env.AI = { run: async name => name.includes('whisper') ? { text: 'شیر تموم شد' } : { response: [] } };
  const before = kitchenOf(sql);
  await send({ voice: { file_id: 'v', duration: 2 }, message_id: 50 }, chat, { waitUntil: task => pending.push(task) });
  await Promise.all(pending);
  assert.equal(messages[0].text, '🎙 موارد شنیده‌شده:\n• شیر');
  assert.equal(messages[0].reply_markup.inline_keyboard[0][0].text, '✅ تمام شد');
  assert.deepEqual(kitchenOf(sql), before);
  await tap(press(messages[0], 'finish'));
  const after = kitchenOf(sql);
  assert.deepEqual(after.inventory.map(item => item.name), ['نان']);
  assert.deepEqual(after.shopping.map(row => [row.text, row.details ?? '']), [['شیر', '']]);
});

test('a two-line finish keeps both products and several packs open the chooser', async t => {
  const { send, tap, env, sql } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env, ['Milk', 'Milk', 'Bread']);
  const card = await (await send({ message_id: 60, text: 'شیر تموم شد\nنان' })).json();
  assert.match(card.text, /• شیر\n• نان/);
  const only = await (await send({ message_id: 61, text: 'شیر' })).json();
  const chooser = await (await tap(press(only, 'finish'))).json();
  assert.equal(chooser.method, 'editMessageText');
  assert.match(chooser.text, /کدام بسته/);
  assert.equal(kitchenOf(sql).inventory.length, 3);
  const done = await (await tap(press(chooser, 'all'))).json();
  assert.equal(done.method, 'editMessageText');
  assert.ok(press(done, 'undo'));
  assert.deepEqual(kitchenOf(sql).inventory.map(item => item.name), ['نان']);
  const again = await (await send({ message_id: 62, text: 'نان' })).json();
  await stocked(env, ['Bread']);
  const cancelled = await (await tap(press(await (await tap(press(again, 'finish'))).json(), '0'))).json();
  assert.equal(cancelled.text, 'چیزی ثبت نشد.');
  assert.deepEqual(cancelled.reply_markup.inline_keyboard, []);
});

test('explicit typed forms stay immediate, commands keep their arguments and chat is not a list', async t => {
  const { send, tap, env, sql } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env);
  const finished = await (await send({ message_id: 70, text: 'شیر تموم شد' })).json();
  assert.ok(press(finished, 'undo'));
  assert.equal(kitchenOf(sql).inventory.length, 0);
  await send({ message_id: 71, text: '+ نان' });
  const placed = await (await send({ message_id: 73, text: '/add برنج' })).json();
  assert.ok(press(placed, 'pantry') && press(placed, 'shopping'));
  await tap(press(placed, 'cancel'));
  assert.deepEqual(kitchenOf(sql).shopping.map(row => row.text), ['شیر', 'نان']);
  assert.match((await (await send({ message_id: 72, text: '/search شیر' })).json()).text, /^موجودی/);
  const before = kitchenOf(sql);
  for (const [i, text] of ['سلام و خسته نباشی', 'ساعت و تاریخ رو بگو', 'شیر داریم؟', 'hello'].entries()) {
    const reply = await (await send({ message_id: 80 + i, text })).json();
    assert.ok(reply.reply_markup.keyboard, text);
  }
  assert.equal(count(sql, 'telegram_receipts'), 0);
  assert.deepEqual(kitchenOf(sql), before);
});

test('the fix reply replaces the card list without saving', async t => {
  const { send, tap, sql } = fixture(t, true);
  await tap('nav:fa');
  const card = await (await send({ message_id: 90, text: 'شیر و نان' })).json();
  const prompt = await (await tap(press(card, 'paste'))).json();
  assert.equal(prefilled(prompt), prompt.text.slice(prompt.entities[0].offset, prompt.entities[0].offset + prompt.entities[0].length));
  const fixed = await (await send({ message_id: 91, text: 'برنج\nشیر | بدون لاکتوز | ۱ لیتر' })).json();
  assert.match(fixed.text, /• برنج\n• شیر · بدون لاکتوز · ۱ لیتر/);
  assert.equal(count(sql, 'kitchen_state'), 0);
});

test('every former menu action is reachable from the More menu', async t => {
  const { send, tap, env } = fixture(t, true);
  env.ASSETS = { fetch: async () => Response.json([]) };
  const more = await (await send({ text: 'More' })).json();
  for (const { callback_data } of more.reply_markup.inline_keyboard.flat()) {
    const reply = await (await tap(callback_data)).json();
    assert.ok(reply.text, callback_data);
    if (!['nav:fa', 'nav:home'].includes(callback_data)) assert.notEqual(reply.text.split('\n')[0], 'Used something up or adding something? Tap its button.', callback_data);
  }
});

test('an unknown short word gets a card, while small talk and questions open the menu', async t => {
  const { send } = fixture(t, true);
  const card = await (await send({ message_id: 1, text: 'Kohlrabi' })).json();
  assert.match(card.text, /What should I do with Kohlrabi/);
  for (const [index, text] of ['سلام', 'hello', 'ok', 'Kohlrabi?'].entries()) {
    const reply = await (await send({ message_id: 2 + index, text })).json();
    assert.doesNotMatch(JSON.stringify(reply), /draft:/, text);
  }
});

test('a dish puts what is missing on one confirmation card, and only the tap writes', async t => {
  const { env, sql, tap } = fixture(t, true);
  env.KITCHEN_ORIGIN = 'https://kitchen.example';
  env.ASSETS = { fetch: async url => Response.json(url.pathname.endsWith('index.json')
    ? [{ id: 'r/1', name: 'املت', kind: 'recipe', category: 'غذای اصلی', time: 15, ingredients: ['*تخم‌مرغ', '*گوجه‌فرنگی'] }]
    : { ingredients: ['تخم‌مرغ: ۳ عدد'], steps: [{ text: 'بپز' }] }) };
  const { state } = await readKitchen(env.DB);
  state.inventory = [{ id: 1, name: 'تخم‌مرغ', section: 'لبنیات و تخم‌مرغ', props: {} }];
  sql.prepare('INSERT INTO kitchen_state VALUES (1, 1, ?)').run(JSON.stringify(state));
  const press = async (reply, pattern) => (await tap(reply.reply_markup.inline_keyboard.flat()
    .find(button => pattern.test(button.text)).callback_data)).json();
  const list = await (await tap('nav:meals')).json();
  const dish = await press(list, /املت/);
  assert.equal(dish.method, 'editMessageText');
  assert.match(dish.text, /Missing: Tomatoes/);
  const card = await press(dish, /Buy/);
  assert.equal(card.method, 'sendMessage');
  assert.equal((await readKitchen(env.DB)).state.shopping.length, 0);
  await press(card, /To buy/);
  assert.deepEqual((await readKitchen(env.DB)).state.shopping.map(row => row.text), ['گوجه‌فرنگی']);
  assert.match((await press(dish, /Buy/)).text, /already saved/);
});

// Telegram, its files and the picture model, as the bot sees them.
function online(network, env, { files = {}, vision, ocr } = {}) {
  const messages = [], jobs = [];
  network.mock.mockImplementation(async (url, init) => {
    if (url.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path: JSON.parse(init.body).file_id } });
    const file = Object.keys(files).find(name => url.endsWith('/' + name));
    if (file) return new Response(files[file]);
    if (url.endsWith('/sendMessage')) messages.push(JSON.parse(init.body));
    return Response.json({ ok: true, result: true });
  });
  if (vision) env.AI = { run: async (_, input) => {
    assert.match(input.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,\/9j\//);
    return { response: JSON.stringify(vision) };
  } };
  if (ocr !== undefined) env.BROWSER = { quickAction: async () => new Response('<pre id="scan-done">' + encodeURIComponent(ocr || '-') + '</pre>') };
  return { messages, ctx: { waitUntil: job => jobs.push(job) }, settled: async () => { while (jobs.length) await jobs.shift(); } };
}
const jpeg = new Uint8Array([255, 216, 255, 224, 0]);
const taken = name => ({ photo: [{ file_id: 'photos/' + name + '.jpg', file_unique_id: name, file_size: 1000 }] });
const answering = (prompt, message) => ({ ...message, reply_to_message: { from: { is_bot: true }, text: prompt.text } });
const actions = view => view.reply_markup.inline_keyboard.flat().map(b => b.callback_data?.split(':').at(-1));

test('the menu keyboard stays: the next message answers what was asked, and «بیشتر» leads back', async t => {
  const { send, tap, env, sql } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env, ['Milk', 'Bread', 'Rice']);
  const names = () => kitchenOf(sql).inventory.map(item => item.name);
  const all = names();
  const say = async text => (await send({ message_id: 40, text })).json();

  const asked = await say('✅ تمام شد');
  assert.equal(asked.reply_markup.is_persistent, true);
  assert.equal(asked.reply_markup.force_reply, undefined);
  await say('شیر');
  assert.equal(names().length, 2);
  // Only one message answers the question; a later name just gets a card.
  await say('نان');
  assert.equal(names().length, 2);
  // Another button drops the question, and so does time.
  await say('✅ تمام شد');
  await say('🛒 لیست خرید');
  await say('نان');
  assert.equal(names().length, 2);
  await say('✅ تمام شد');
  sql.exec('UPDATE telegram_waiting SET expires_at=0');
  await say('نان');
  assert.equal(names().length, 2);
  assert.equal(all.length, 3);

  const more = await say('📋 بیشتر');
  for (const data of ['nav:spending', 'nav:low', 'nav:finished', 'nav:recent', 'nav:receipt']) {
    const view = await (await tap(data)).json();
    assert.equal(view.method, 'editMessageText', data);
    assert.ok(view.reply_markup.inline_keyboard.flat().some(b => b.callback_data === 'nav:more'), data);
  }
  const back = await (await tap('nav:more')).json();
  assert.equal(back.method, 'editMessageText');
  assert.deepEqual(back.reply_markup, more.reply_markup);
});

test('«تموم شد» finishes exact typed names at once, with one undo', async t => {
  const { send, tap, env, sql } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env, ['Milk', 'Bread', 'Rice']);
  const prompt = await (await send({ message_id: 1, text: '✅ تمام شد' })).json();
  assert.ok(prompt.reply_markup.keyboard);
  const both = await (await send(answering(prompt, { message_id: 2, text: 'شیر و نان' }))).json();
  assert.deepEqual(kitchenOf(sql).inventory.map(item => item.name), ['برنج']);
  assert.equal(both.reply_markup.inline_keyboard.flat().length, 1);
  await tap(press(both, 'undo'));
  assert.equal(kitchenOf(sql).inventory.length, 3);
  const before = kitchenOf(sql);
  const unsure = await (await send(answering(prompt, { message_id: 3, text: 'شیر و کهلرابی' }))).json();
  assert.deepEqual(actions(unsure), ['finish', 'paste', 'cancel']);
  assert.deepEqual(kitchenOf(sql), before);
});

test('a photo sent to «تموم شد» lists what it shows and waits for one tap', async t => {
  const { send, tap, env, sql, network, status } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env, ['Milk', 'Bread']);
  const prompt = await (await tap('nav:finish')).json();
  const bot = online(network, env, { files: { 'photos/empty.jpg': jpeg }, vision: [{ name: 'شیر', details: 'Bio', quantity: '' }] });
  await send(answering(prompt, { message_id: 5, ...taken('empty') }), chat, bot.ctx);
  await bot.settled();
  assert.match(bot.messages[0].text, /📷.*\n• شیر · Bio/);
  assert.deepEqual(actions(bot.messages[0]), ['finish', 'paste', 'cancel']);
  assert.equal(kitchenOf(sql).inventory.length, 2);
  assert.deepEqual((await status()).receipts, []);
  assert.equal(count(sql, 'telegram_scans'), 0);
  // The same button on a caption, without tapping «تموم شد» first.
  await send({ message_id: 6, caption: 'تموم شد', ...taken('empty') }, chat, bot.ctx);
  await bot.settled();
  assert.deepEqual(actions(bot.messages[1]), ['finish', 'paste', 'cancel']);
});

test('an unreadable photo says so, and a photo to add falls back from receipt to products', async t => {
  const { send, tap, env, sql, network } = fixture(t, true);
  await tap('nav:fa');
  const bot = online(network, env, { files: { 'photos/a.jpg': jpeg, 'photos/b.jpg': jpeg }, vision: [], ocr: '' });
  await send(answering({ text: '✅ چی تموم شد؟\nمتن، ویس، عکس یا JSON.' }, { message_id: 7, ...taken('a') }), chat, bot.ctx);
  await bot.settled();
  assert.match(bot.messages[0].text, /پیدا نشد|متن فیش/);
  assert.equal(count(sql, 'telegram_receipts'), 0);
  env.AI = { run: async () => ({ response: [{ name: 'موز', quantity: '', details: '' }] }) };
  await send(answering(await (await tap('nav:add')).json(), { message_id: 8, ...taken('b') }), chat, bot.ctx);
  await bot.settled();
  assert.match(bot.messages[1].text, /• موز/);
  assert.deepEqual(actions(bot.messages[1]), ['pantry', 'shopping', 'paste', 'cancel']);
  await tap(press(bot.messages[1], 'pantry'));
  assert.deepEqual(kitchenOf(sql).inventory.map(item => item.name), ['موز']);
});

test('JSON works for both buttons, pasted or as a file', async t => {
  const { send, tap, env, sql, network } = fixture(t, true);
  await tap('nav:fa');
  await stocked(env, ['Milk', 'Bread']);
  const finish = await (await tap('nav:finish')).json();
  const add = await (await tap('nav:add')).json();
  const done = await (await send(answering(finish, { message_id: 9, text: '["شیر"]' }))).json();
  assert.ok(press(done, 'undo'));
  assert.deepEqual(kitchenOf(sql).inventory.map(item => item.name), ['نان']);

  const card = await (await send(answering(add, { message_id: 10, text: '[{"نام": "برنج", "تعداد": 2, "note": "x"}]' }))).json();
  assert.match(card.text, /• برنج · 2/);
  assert.deepEqual(actions(card), ['pantry', 'shopping', 'paste', 'cancel']);
  const repeated = await (await send(answering(add, { message_id: 9, text: '["شیر"]' }))).json();
  assert.match(repeated.text, /قبلاً/);

  const file = JSON.stringify({ store: 'Migros', date: '2026-12-20', items: [{ name: 'پنیر', price: 4.5 }, { name: 'کره', price: '3.20' }] });
  const bot = online(network, env, { files: { 'documents/list.json': file } });
  const document = { file_id: 'documents/list.json', file_name: 'list.json', file_size: file.length };
  const receipt = await (await send(answering(add, { message_id: 11, document }), chat, bot.ctx)).json();
  assert.match(receipt.text, /Migros · 2026-12-20/);
  assert.deepEqual(actions(receipt), ['save', 'pantry', 'more', 'cancel']);
  assert.equal(count(sql, 'v2_expenses'), 0);
  await tap(press(receipt, 'save'));
  assert.equal(sql.prepare('SELECT sum(amount_cents) AS n FROM v2_expenses').get().n, 770);

  const before = kitchenOf(sql);
  for (const [i, text] of ['[{"name": "شیر"', '{}', '[{"details": "x"}]'].entries()) {
    const reply = await (await send({ message_id: 20 + i, text })).json();
    assert.doesNotMatch(JSON.stringify(reply), /draft:/, text);
    assert.match(reply.text, /JSON|قلم/, text);
  }
  assert.deepEqual(kitchenOf(sql), before);
});

test('opening the menu publishes the command list for this chat only', async t => {
  const { send, env, network } = fixture(t, true);
  const sent = [];
  network.mock.mockImplementation(async (url, init) => { sent.push([url.split('/').at(-1), JSON.parse(init.body)]); return Response.json({ ok: true, result: true }); });
  const jobs = [];
  await send({ text: '/start' }, chat, { waitUntil: job => jobs.push(job) });
  await Promise.all(jobs);
  assert.equal(sent[0][0], 'setMyCommands');
  assert.deepEqual(sent[0][1].scope, { type: 'chat', chat_id: chat });
  assert.deepEqual(sent[1], ['setChatMenuButton', { chat_id: chat, menu_button: { type: 'commands' } }]);
  assert.ok(env);
});

// What the correction link would write into the message box.
function prefilled(prompt) {
  const url = new URL(prompt.reply_markup.inline_keyboard[0][0].url);
  assert.equal(url.origin + url.pathname, 'https://t.me/KitchenTestBot');
  return url.searchParams.get('text');
}
