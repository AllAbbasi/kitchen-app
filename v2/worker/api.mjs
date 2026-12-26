import { getExpenses, getPrices, applyExpenseOperation } from '../expenses/worker.mjs';
import { importPurchase } from '../purchases/worker.mjs';
import { maxPurchaseBytes } from '../purchases/input.mjs';
import { extractReceipt } from '../receipts/scan.mjs';
import { maxAudioBytes, pantryDraft, voiceDraft } from '../receipts/pantry-draft.mjs';
import { ApiError, badInput, flag, text } from '../server/validation.mjs';
import { recipeDetail, recipeIndex } from './catalogue.mjs';
import { productPictures } from './pictures.mjs';
import { kitchenApi } from './kitchen.mjs';
import { checkOrigin } from './private-access.mjs';

const supportedGet = new Set(['/api/health', '/api/state', '/api/recipes', '/api/recipe', '/api/expenses', '/api/prices']);
const requestLimit = maxPurchaseBytes;

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readVoice(request, url) {
  checkOrigin(request, url);
  if (!/^audio\/(?:webm|mp4|ogg|mpeg|wav|x-m4a)(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    throw new ApiError(415, 'فرمت صدا پشتیبانی نمی‌شود.');
  }
  if (!request.body || Number(request.headers.get('Content-Length')) > maxAudioBytes) throw new ApiError(413, 'حداکثر ۴ مگابایت.');
  const parts = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxAudioBytes) throw new ApiError(413, 'حداکثر ۴ مگابایت.');
    parts.push(chunk);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export async function readJson(request, url) {
  checkOrigin(request, url);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) {
    throw new ApiError(415, 'درخواست باید به صورت JSON باشد.');
  }
  if (Number(request.headers.get('Content-Length')) > requestLimit) {
    throw new ApiError(413, 'اندازهٔ درخواست بیش از حد مجاز است.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw badInput('درخواست JSON معتبر نیست.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > requestLimit) {
        await reader.cancel();
        throw new ApiError(413, 'اندازهٔ درخواست بیش از حد مجاز است.');
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try {
    const value = JSON.parse(body);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw badInput('درخواست JSON معتبر نیست.');
    return value;
  } catch {
    throw badInput('درخواست JSON معتبر نیست.');
  }
}

async function recipeOperation(env, url, body) {
  const id = text(body.name, 'شناسهٔ دستور', { limit: 500 });
  await recipeDetail(env, url, id);
  if (body.op === 'recipe.favorite') {
    const favorite = flag(body.favorite, 'علاقه‌مندی', true);
    const sql = favorite ? 'INSERT OR IGNORE INTO recipe_favorites (recipe_id) VALUES (?)' : 'DELETE FROM recipe_favorites WHERE recipe_id = ?';
    await env.DB.prepare(sql).bind(id).run();
    return favorite;
  }
  if (body.op === 'recipe.cooked') {
    await env.DB.prepare('INSERT INTO recipe_cooking_log (recipe_id, cooked_at) VALUES (?, ?)').bind(id, new Date().toISOString()).run();
    return true;
  }
  throw badInput('عملیات ناشناخته است.');
}

// One household's data. env.DB decides whose.
export async function api(request, env, url) {
  const { pathname } = url;
  if (request.method === 'POST' && pathname === '/api/pantry/draft') {
    return json(await pantryDraft(env.AI, await readJson(request, url)));
  }
  if (request.method === 'POST' && pathname === '/api/pantry/voice') {
    return json(await voiceDraft(env.AI, await readVoice(request, url), url.searchParams.get('language')));
  }
  if (pathname === '/api/receipt/extract' && request.method === 'POST') {
    return json(extractReceipt(await readJson(request, url)));
  }
  if (request.method === 'GET') {
    switch (pathname) {
      case '/api/health': return json({ ok: true });
      case '/api/state': return kitchenApi(request, env, url);
      case '/api/expenses': return json(await getExpenses(env.DB, url.searchParams.get('month')));
      case '/api/prices': return json(await getPrices(env.DB, url.searchParams.get('q')));
      case '/api/recipe': {
        const id = text(url.searchParams.get('id'), 'شناسهٔ دستور', { limit: 500 });
        return json(await recipeDetail(env, url, id));
      }
      case '/api/recipes': {
        const [recipes, favorites] = await Promise.all([
          recipeIndex(env, url),
          env.DB.prepare('SELECT recipe_id FROM recipe_favorites').all(),
        ]);
        const favoriteIds = new Set(favorites.results.map(row => row.recipe_id));
        return json(recipes.map(recipe => ({ ...recipe, favorite: favoriteIds.has(recipe.id) })));
      }
    }
  }
  if (request.method === 'POST' && pathname === '/api/pictures') {
    return json({ pictures: await productPictures(env, await readJson(request, url)) });
  }
  if (request.method === 'POST' && pathname === '/api/op') {
    const body = await readJson(request, url);
    if (typeof body.op !== 'string') throw badInput('عملیات ناشناخته است.');
    if (body.op === 'purchase.import') return json({ ok: true, result: await importPurchase(env.DB, body.purchase) });
    if (body.op.startsWith('inv.') || body.op.startsWith('shop.')) return kitchenApi(request, env, url, body);
    if (body.op.startsWith('expense.')) return json({ ok: true, result: await applyExpenseOperation(env.DB, body) });
    if (body.op.startsWith('recipe.')) return json({ ok: true, result: await recipeOperation(env, url, body) });
    throw badInput('عملیات ناشناخته است.');
  }
  const postOnly = pathname === '/api/op' || pathname === '/api/receipt/extract';
  if (supportedGet.has(pathname) || postOnly) {
    return new Response(JSON.stringify({ error: 'این روش درخواست پشتیبانی نمی‌شود.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Allow: postOnly ? 'POST' : 'GET' },
    });
  }
  throw new ApiError(404, 'مسیر پیدا نشد.');
}

export function failure(error) {
  if (error instanceof ApiError) return json({ error: error.message }, error.status);
  console.error('Kitchen request failed:', error);
  return json({ error: 'خطایی در آشپزخانه رخ داد. دوباره تلاش کنید.' }, 500);
}
