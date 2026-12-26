import { resumeScans } from './telegram-media.mjs';
import { readerRequest } from './telegram-inbox.mjs';
import { contentSecurityPolicy, immutableAsset } from '../receipts/ocr-headers.mjs';
import { api, failure, json, readJson } from './api.mjs';
import { householdApi } from './household.mjs';
import { accountApi, publicAccountRoute } from './accounts.mjs';
import { checkOrigin, checkPrivateAccess } from './private-access.mjs';
import { telegramApi } from './telegram.mjs';
import { routeReader, routeWebhook } from './telegram-route.mjs';

// The sign-in page shows the app's fonts before anyone has signed in.
const signInFonts = new Set(['/fonts/Vazirmatn.woff2', '/fonts/Vazirmatn-Bold.woff2']);

async function publicFont(request, env, url) {
  // Never forward a household's credentials, cookies or query to public assets.
  const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname, url.origin), {
    method: request.method, redirect: 'manual',
  }));
  if (asset.status !== 200 || asset.redirected) return new Response(null, { status: 404 });
  const headers = new Headers({ 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  for (const name of ['Content-Type', 'Content-Length', 'ETag']) {
    const value = asset.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(request.method === 'HEAD' ? null : asset.body, { headers });
}

export { Household } from './household.mjs';

export default {
  async scheduled(_event, env) { await resumeScans(env); },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (signInFonts.has(url.pathname) && ['GET', 'HEAD'].includes(request.method)) return await publicFont(request, env, url);
      if (url.pathname === '/api/telegram/webhook') return await routeWebhook(request, env, url, () => readJson(request, url), ctx);
      const scan = await routeReader(request, env) ?? await readerRequest(request, env, url);
      if (scan) return scan;
      const page = await publicAccountRoute(request, env, url);
      if (page) return page;
      const { user, response: refused } = await checkPrivateAccess(request, env, url);
      if (refused) return refused;
      // A session cookie travels with any request from this browser, so every change must come from this site.
      if (env.KITCHEN_STANDALONE === '1' && !['GET', 'HEAD'].includes(request.method)) checkOrigin(request, url);
      const account = await accountApi(request, env, url, user, () => readJson(request, url));
      if (account) return account;
      if (url.pathname.startsWith('/api/') && user && user.household !== 'home') return await householdApi(request, env, url, user);
      if (url.pathname === '/api/telegram' || url.pathname.startsWith('/api/telegram/')) {
        return await telegramApi(request, env, url, () => readJson(request, url));
      }
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      if (url.pathname.startsWith('/_catalogue/') || !['GET', 'HEAD'].includes(request.method)) {
        return new Response('Not found', { status: 404 });
      }
      const asset = await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      if (env.KITCHEN_STANDALONE === '1') {
        response.headers.set('Cache-Control', asset.ok && immutableAsset(url.pathname)
          ? 'private, max-age=31536000, immutable' : 'private, no-store');
      }
      response.headers.set('X-Content-Type-Options', 'nosniff');
      response.headers.set('Referrer-Policy', 'no-referrer');
      const policy = contentSecurityPolicy(url.pathname);
      response.headers.set('Content-Security-Policy', env.KITCHEN_STANDALONE === '1' ? policy + "; frame-ancestors 'none'" : policy);
      return response;
    } catch (error) {
      return failure(error);
    }
  },
};
