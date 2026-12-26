import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as inbox from '../worker/telegram-inbox.mjs';
import worker from '../worker/index.mjs';

const origin = 'https://kitchen.invalid';
const key = 'f'.repeat(64);
const now = Math.floor(Date.now()/1000);

test('a private scan can only load scoped OCR files and its pending image, never the kitchen', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of ['0004_purchase_imports','0008_telegram','0011_telegram_scans']) {
    db.exec(readFileSync(new URL('../drizzle/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  db.prepare('INSERT INTO telegram_receipts VALUES (?, ?, ?, ?, ?)').run(key,100,'photo','now',now+50);
  db.prepare('INSERT INTO telegram_scans (id, token, lease_until) VALUES (?, ?, ?)').run(key,'a'.repeat(32),now+45);
  const env = {
    KITCHEN_STANDALONE: '1', KITCHEN_ACCESS_PASSWORD: 'test-password-12345',
    DB: {prepare(query) { return {bind:(...args)=>({first:()=>db.prepare(query).get(...args)})}; }},
    ASSETS:{fetch(req){assert.equal(req.headers.has('cookie'),false);return new Response('asset');}},
  };
  const get = (path, token = 'a'.repeat(32)) => worker.fetch(new Request(origin+path,{headers:{Cookie:'__Host-kitchen-scan='+token}}),env);
  assert.equal((await get('/api/telegram/reader','untrusted')).status,401);
  assert.equal((await get('/api/telegram/reader')).status,200);
  assert.equal((await get('/assets/telegram-scanner.js')).status,200);
  assert.equal((await get('/ocr/paddle-v5-latin/model.tar')).status,200);
  for (const path of ['/', '/_catalogue/details/a.json','/api/state','/api/telegram','/api/telegram/photo?id='+key]) {
    assert.equal((await get(path)).status,401);
  }
  db.exec('UPDATE telegram_scans SET lease_until=0');
  assert.equal((await get('/api/telegram/reader')).status,401);
});

test('Browser Run returns scanner text and never sends bot or kitchen credentials', async () => {
  const token = 'a'.repeat(32);
  const browser = {async quickAction(action, input) {
    assert.equal(action,'content');
    assert.equal(input.url,origin+'/api/telegram/reader');
    assert.equal(input.setExtraHTTPHeaders['X-Kitchen-Scan'],token);
    assert.equal(input.waitForSelector.selector,'#scan-done');
    const text=encodeURIComponent('MIGROS\nSpinach 2.10');
    return new Response('<html><body><pre id="scan-done">'+text+'</pre></body></html>');
  }};
  assert.equal(await inbox.readInCloud(browser,origin,token),'MIGROS\nSpinach 2.10');
  await assert.rejects(inbox.readInCloud({quickAction:async()=>new Response('busy',{status:429})},origin,token));
});

test('Browser Run wraps rendered HTML in a JSON result on Cloudflare', async()=>{
 const browser={quickAction:async()=>Response.json({success:true,result:'<body><pre id="scan-done">Denner%0AMilk%201.95</pre></body>'})};
 assert.equal(await inbox.readInCloud(browser,origin,'b'.repeat(32)),'Denner\nMilk 1.95');
});
