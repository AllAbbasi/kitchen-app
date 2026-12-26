import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { contentSecurityPolicy, immutableAsset } from '../receipts/ocr-headers.mjs';
import { extractReceipt } from '../receipts/scan.mjs';
import { pantryDraft } from '../receipts/pantry-draft.mjs';
import { maxPurchaseBytes } from '../purchases/input.mjs';
import { plannerFiles, plannerHeaders } from '../scripts/planner-assets.mjs';
import { configureDatabase, root } from './database.mjs';

await configureDatabase();
const { closeDb, getDb } = await import('../../lib/db.mjs');
const { ApiError, kitchenState, operation, recipeDetail, recipeList } = await import('./kitchen.mjs');
getDb();

const port = Number(process.env.KITCHEN_V2_PORT ?? '4781');
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('KITCHEN_V2_PORT must be an integer between 0 and 65535.');
}
const externalOrigin = process.env.KITCHEN_V2_ORIGIN
  ? new URL(process.env.KITCHEN_V2_ORIGIN).origin
  : null;
const host = '127.0.0.1';
const maxBodyBytes = maxPurchaseBytes;
const dist = path.join(root, 'v2', 'dist');
const plan = path.join(dist, 'plan');
const files = path.join(root, 'public');

const mime = {
  '.css': 'text/css; charset=utf-8',
  '.gz': 'application/gzip',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.tar': 'application/x-tar',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw new ApiError(415, 'درخواست باید به صورت JSON باشد.');
  }
  if (Number(req.headers['content-length']) > maxBodyBytes) {
    req.resume();
    throw new ApiError(413, 'اندازهٔ درخواست بیش از حد مجاز است.');
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= maxBodyBytes) chunks.push(chunk);
      else reject(new ApiError(413, 'اندازهٔ درخواست بیش از حد مجاز است.'));
    });
    req.on('end', () => {
      if (size > maxBodyBytes) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ApiError(400, 'درخواست JSON معتبر نیست.'));
      }
    });
    req.on('error', reject);
  });
}

function hostAllowed(requestHost) {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(requestHost || '') ||
    (externalOrigin && new URL(externalOrigin).host === requestHost);
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (origin && origin !== externalOrigin && origin !== `http://${req.headers.host}`) {
    throw new ApiError(403, 'مبدأ درخواست معتبر نیست.');
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    throw new ApiError(403, 'مبدأ درخواست معتبر نیست.');
  }
}

function sharedAsset(pathname) {
  for (const directory of ['fonts', 'recipe-images']) {
    const prefix = `/${directory}/`;
    if (!pathname.startsWith(prefix)) continue;
    const raw = pathname.slice(prefix.length);
    const decoded = decodeURIComponent(raw);
    if (!decoded || /[/\\\0]/.test(decoded) || decoded === '.' || decoded === '..') return null;
    const folder = path.join(files, directory);
    // Some original recipe files use percent escapes as literal filenames.
    const name = fs.existsSync(path.join(folder, raw)) ? raw : decoded;
    return { folder, name };
  }
  return null;
}

async function staticFile(req, res, pathname) {
  const plannerAsset = plannerFiles.get(pathname);
  const target = plannerAsset ? { folder: plan, name: plannerAsset } : sharedAsset(pathname) || {
    folder: dist,
    name: pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1)),
  };
  const { folder, name } = target;
  let absolute;
  try {
    absolute = fs.realpathSync(path.resolve(folder, name));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
  if (!absolute.startsWith(folder + path.sep)) return false;
  // Reject paths that become planner files only after decoding or resolving a symlink.
  if (absolute.startsWith(plan + path.sep) && (!plannerAsset || absolute !== path.join(plan, plannerAsset))) return false;
  const type = mime[path.extname(absolute).toLowerCase()];
  if (!type) return false;
  const stat = fs.statSync(absolute);
  if (!stat.isFile()) return false;
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': pathname === '/' ? 'no-cache'
      : immutableAsset(pathname) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
    ...(plannerAsset ? plannerHeaders : {}),
  });
  if (req.method === 'HEAD') res.end();
  else await pipeline(fs.createReadStream(absolute), res);
  return true;
}

const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (!hostAllowed(req.headers.host)) throw new ApiError(403, 'نشانی میزبان معتبر نیست.');
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    res.setHeader('Content-Security-Policy', `${contentSecurityPolicy(pathname)}; frame-ancestors 'self'`);
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/pantry/draft' && req.method === 'POST') {
        checkOrigin(req);
        return json(res, 200, await pantryDraft(null, await readJson(req)));
      }
      if (pathname === '/api/pantry/voice' && req.method === 'POST') {
        checkOrigin(req);
        req.resume();
        throw new ApiError(503, 'برای تبدیل صدا به متن از نسخهٔ کلادفلر استفاده کنید.');
      }
      if (pathname === '/api/receipt/extract' && req.method === 'POST') {
        checkOrigin(req);
        return json(res, 200, extractReceipt(await readJson(req)));
      }
      if (req.method === 'GET') {
        if (pathname === '/api/health') return json(res, 200, { ok: true });
        if (pathname === '/api/state') return json(res, 200, kitchenState());
        if (pathname === '/api/recipes') return json(res, 200, recipeList());
        if (pathname === '/api/recipe') return json(res, 200, recipeDetail(url.searchParams.get('id')));
        if (pathname === '/api/expenses') {
          const { getExpenses } = await import('../expenses/node.mjs');
          return json(res, 200, getExpenses(url.searchParams.get('month')));
        }
        if (pathname === '/api/prices') {
          const { getPrices } = await import('../expenses/node.mjs');
          return json(res, 200, getPrices(url.searchParams.get('q')));
        }
      }
      if (req.method === 'POST' && pathname === '/api/op') {
        checkOrigin(req);
        const body = await readJson(req);
        if (body?.op === 'purchase.import') {
          const { importPurchase } = await import('../purchases/node.mjs');
          return json(res, 200, { ok: true, result: await importPurchase(body.purchase) });
        }
        if (typeof body?.op === 'string' && body.op.startsWith('expense.')) {
          const { applyExpenseOperation } = await import('../expenses/node.mjs');
          return json(res, 200, { ok: true, result: applyExpenseOperation(body) ?? null });
        }
        return json(res, 200, { ok: true, result: operation(body) });
      }
      if (['/api/health', '/api/state', '/api/recipes', '/api/recipe', '/api/expenses', '/api/prices', '/api/op', '/api/receipt/extract'].includes(pathname)) {
        res.setHeader('Allow', pathname === '/api/op' || pathname === '/api/receipt/extract' ? 'POST' : 'GET');
        throw new ApiError(405, 'این روش درخواست پشتیبانی نمی‌شود.');
      }
      throw new ApiError(404, 'مسیر پیدا نشد.');
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/plan') {
        res.writeHead(308, { ...plannerHeaders, Location: '/plan/' + url.search });
        return res.end();
      }
      if (pathname.startsWith('/plan/') && !plannerFiles.has(pathname)) throw new ApiError(404, 'فایل پیدا نشد.');
      if (await staticFile(req, res, pathname)) return;
      if (pathname === '/' && !fs.existsSync(path.join(dist, 'index.html'))) {
        throw new ApiError(503, 'رابط آماده نیست. ابتدا npm run build را در پوشه v2 اجرا کنید.');
      }
      throw new ApiError(404, 'فایل پیدا نشد.');
    }
    res.setHeader('Allow', 'GET, HEAD');
    throw new ApiError(405, 'این روش درخواست پشتیبانی نمی‌شود.');
  } catch (error) {
    if (res.headersSent || res.destroyed) return;
    req.resume();
    if (error instanceof ApiError) json(res, error.status, { error: error.message });
    else if (error instanceof URIError) json(res, 400, { error: 'مسیر درخواست معتبر نیست.' });
    else {
      console.error(error);
      json(res, 500, { error: 'خطایی در سرور رخ داد.' });
    }
  }
});

server.listen(port, host, () => console.log(`Kitchen v2 listening at http://${host}:${server.address().port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => closeDb()));
}
