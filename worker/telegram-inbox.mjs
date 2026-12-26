import { contentSecurityPolicy } from '../receipts/ocr-headers.mjs';
import { ApiError, badInput } from '../server/validation.mjs';

const limit = 15 * 1024 * 1024;
const now = () => Math.floor(Date.now() / 1000);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = value => Response.json(value, { headers });
const receiptKey = /^[a-f0-9]{64}$/;
const namePattern = /^[A-Za-z0-9_]{2,29}bot$/i;
export function canPair(env) {
  return namePattern.test(env.KITCHEN_TELEGRAM_BOT_USERNAME ?? '') &&
    /^\d{5,}:[a-zA-Z0-9_-]{25,}$/.test(env.KITCHEN_TELEGRAM_BOT_TOKEN ?? '');
}

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

export async function pairedOwner(db) {
  return (await db.prepare('SELECT chat_id FROM telegram_pairing WHERE id = 1').first())?.chat_id;
}

export async function useLink(db, code, owner) {
  if (!/^[a-f0-9]{32}$/.test(code)) return false;
  const change = await db.prepare(`UPDATE telegram_pairing SET chat_id = ?, code_hash = NULL, expires_at = NULL
    WHERE id = 1 AND chat_id IS NULL AND code_hash = ? AND expires_at > ?`).bind(owner, await digest(code), now()).run();
  return change.meta.changes === 1;
}

function trim(db) {
  return db.prepare(`DELETE FROM telegram_receipts
    WHERE expires_at <= ? OR EXISTS (
      SELECT 1 FROM purchase_imports WHERE import_key = 'receipt:telegram:' || telegram_receipts.id
    )`).bind(now());
}

export async function queuePhoto(db, owner, photo, identity) {
  if (!photo || typeof photo.file_id !== 'string' || typeof photo.file_unique_id !== 'string' ||
      !photo.file_id || !photo.file_unique_id || photo.file_id.length > 512 || photo.file_unique_id.length > 256 ||
      photo.file_size > limit) return { result: 'invalid' };
  return queueEntry(db, owner, identity ?? 'receipt/' + photo.file_unique_id, photo.file_id);
}

export async function queueEntry(db, owner, identity, fileId = 'pantry:list') {
  const id = await digest(identity);
  const [, saved, existing, count] = await db.batch([
    trim(db),
    db.prepare(`INSERT INTO telegram_receipts (id, chat_id, file_id, created_at, expires_at)
      SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = ?)
        AND (SELECT COUNT(*) FROM telegram_receipts) < 50
      ON CONFLICT(id) DO NOTHING`).bind(id, owner, fileId, new Date().toISOString(), now() + 30 * 86400, 'receipt:telegram:' + id),
    db.prepare('SELECT id FROM telegram_receipts WHERE id = ? AND chat_id = ?').bind(id, owner),
    db.prepare('SELECT 1 FROM purchase_imports WHERE import_key = ?').bind('receipt:telegram:' + id),
  ]);
  if (saved.meta.changes || existing.results.length) {
    return { result: saved.meta.changes ? 'queued' : 'pending', id };
  }
  return { result: count.results.length ? 'saved' : 'full' };
}

export async function photoResponse(token, fileId) {
  // Never return or log a Telegram file URL. It contains the bot credential.
  try {
    const info = await fetch('https://api.telegram.org/bot' + token + '/getFile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: fileId }), redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    if (!info.ok) throw new Error();
    const { result } = await info.json();
    if (typeof result?.file_path !== 'string' || result.file_size > limit ||
        !/^(?:photos|documents)\/[\w.-]+\.jpe?g$/i.test(result.file_path)) throw new Error();
    const image = await fetch('https://api.telegram.org/file/bot' + token + '/' + result.file_path, {
      redirect: 'manual', signal: AbortSignal.timeout(20000),
    });
    if (!image.ok || Number(image.headers.get('Content-Length')) > limit) throw new Error();
    const bytes = new Uint8Array(await image.arrayBuffer());
    if (bytes.length > limit || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw new Error();
    return new Response(bytes, { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
  } catch {
    throw new ApiError(502, 'دریافت عکس فیش از تلگرام ممکن نشد. دوباره تلاش کنید.');
  }
}

// Called only behind household authentication. POST requests also pass the normal origin check.
export async function inbox(request, env, url, readBody, pinned) {
  const db = env.DB;
  const action = url.pathname;
  if (!canPair(env)) return json({ enabled: false, linked: false, bot: '', receipts: [] });
  const owner = pinned ?? await pairedOwner(db);
  if (request.method === 'GET' && action === '/api/telegram') {
    const receipts = owner ? (await db.prepare(`SELECT id, created_at AS createdAt FROM telegram_receipts
      WHERE chat_id = ? AND file_id != 'pantry:list' AND expires_at > ? AND NOT EXISTS (
        SELECT 1 FROM purchase_imports WHERE import_key = 'receipt:telegram:' || telegram_receipts.id
      ) ORDER BY created_at DESC`).bind(owner, now()).all()).results : [];
    return json({ enabled: true, linked: Boolean(owner), canUnlink: !pinned, bot: env.KITCHEN_TELEGRAM_BOT_USERNAME, receipts });
  }
  if (request.method === 'POST') {
    const body = await readBody();
    if (action === '/api/telegram/link' && !owner) {
      const code = crypto.randomUUID().replaceAll('-', '');
      const result = await db.prepare(`INSERT INTO telegram_pairing(id, code_hash, expires_at) VALUES(1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at WHERE chat_id IS NULL`)
        .bind(await digest(code), now() + 600).run();
      if (result.meta.changes !== 1) throw new ApiError(409, 'تلگرام قبلاً متصل شده است.');
      const kitchen = env.KITCHEN_HOUSEHOLD?.replaceAll('-', '') ?? '';
      return json({ url: 'https://t.me/' + env.KITCHEN_TELEGRAM_BOT_USERNAME + '?start=' + kitchen + code });
    }
    if (action === '/api/telegram/unlink' && !pinned) {
      await db.batch(['telegram_pairing', 'telegram_receipts', 'telegram_finish_intents','telegram_actions','telegram_settings','telegram_waiting','telegram_voice_status','telegram_scans','telegram_drafts'].map(table =>
        db.prepare('DELETE FROM ' + table)));
      return json({ ok: true });
    }
    if (action === '/api/telegram/dismiss' && owner) {
      if (typeof body.id !== 'string' || !receiptKey.test(body.id)) throw badInput('شناسهٔ فیش نامعتبر است.');
      await db.prepare('DELETE FROM telegram_receipts WHERE id = ? AND chat_id = ?').bind(body.id, owner).run();
      return json({ ok: true });
    }
  }
  if (owner && request.method === 'GET' && action === '/api/telegram/photo') {
    const id = url.searchParams.get('id');
    if (!receiptKey.test(id)) throw badInput('شناسهٔ فیش نامعتبر است.');
    const row = await db.prepare(`SELECT file_id FROM telegram_receipts WHERE id = ? AND chat_id = ? AND file_id != 'pantry:list' AND expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = ?)`).bind(id, owner, now(), 'receipt:telegram:' + id).first();
    if (!row) throw new ApiError(404, 'فیش پیدا نشد.');
    return photoResponse(env.KITCHEN_TELEGRAM_BOT_TOKEN, row.file_id);
  }
  return new Response(null, { status: 404 });
}

// Browser Run receives a temporary grant for one pending photo. It cannot use
// household APIs, retrieve other photos, or submit a purchase.
export async function readerRequest(request, env, url) {
  if (request.method !== 'GET' || env.KITCHEN_STANDALONE !== '1') return null;
  const token = request.headers.get('X-Kitchen-Scan') ??
    /(?:^|;\s*)__Host-kitchen-scan=([a-f0-9]{32})(?:;|$)/.exec(request.headers.get('Cookie') || '')?.[1];
  if (!/^[a-f0-9]{32}$/.test(token ?? '')) return null;
  const page = url.pathname === '/api/telegram/reader';
  const photo = url.pathname === '/api/telegram/reader-photo';
  if (!page && !photo && !/^\/(?:assets\/[\w.-]+\.(?:js|wasm)|ocr\/(?:[\w-]+\/)?[\w.-]+\.(?:tar|gz|js))$/.test(url.pathname)) return null;
  const row = await env.DB.prepare(`SELECT r.file_id FROM telegram_scans s JOIN telegram_receipts r ON r.id = s.id
    WHERE s.token = ? AND s.lease_until > ? AND r.expires_at > ? AND NOT EXISTS (
      SELECT 1 FROM purchase_imports WHERE import_key = 'receipt:telegram:' || s.id
    )`).bind(token, now(), now()).first();
  if (!row) return null;
  if (page) return new Response('<!doctype html><meta charset="utf-8"><body><script type="module" src="/assets/telegram-scanner.js"></script></body>', {
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Set-Cookie': '__Host-kitchen-scan=' + token + '; Path=/; Max-Age=60; Secure; HttpOnly; SameSite=Strict' },
  });
  if (photo) return photoResponse(env.KITCHEN_TELEGRAM_BOT_TOKEN, row.file_id);
  const asset = await env.ASSETS.fetch(new Request(url.origin + url.pathname));
  const res = new Response(asset.body, asset);
  res.headers.set('Cache-Control', 'private, no-store');
  res.headers.set('Content-Security-Policy', contentSecurityPolicy(url.pathname));
  return res;
}

export async function readInCloud(browser, origin, token, household) {
  const response = await browser.quickAction('content', {
    url: origin + '/api/telegram/reader',
    setExtraHTTPHeaders: { 'X-Kitchen-Scan': token, ...(household ? { 'X-Kitchen-Home': household } : {}) },
    gotoOptions: { waitUntil: 'domcontentloaded', timeout: 12000 },
    waitForSelector: { selector: '#scan-done', timeout: 26000 },
    allowRequestPattern: ['^' + origin.replaceAll('.', '\\.') + '/'],
  });
  if (!response.ok) throw new Error('Reader unavailable (' + response.status + ')');
  const html = response.headers.get('Content-Type')?.includes('application/json')
    ? (await response.json()).result : await response.text();
  const text = /<pre id="scan-done">([^<]+)<\/pre>/.exec(html)?.[1];
  if (!text || text === '-') return '';
  return decodeURIComponent(text);
}
