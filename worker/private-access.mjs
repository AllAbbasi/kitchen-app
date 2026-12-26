import { ApiError } from '../server/validation.mjs';
import { loginPage } from './login-page.mjs';

const encoder = new TextEncoder();
export const sessionCookie = '__Host-kitchen_session';
// Set on sign-out so that Basic credentials still cached by that browser are ignored.
export const signedOutCookie = '__Host-kitchen_signed_out';
export const builtinName = 'kitchen';

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

export const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
export const sha256 = async (value) => hex(await digest(value));
export const seconds = () => Math.floor(Date.now() / 1000);

export async function secretsMatch(actual, required) {
  const [actualHash, requiredHash] = await Promise.all([digest(actual), digest(required)]);
  let difference = 0;
  for (let index = 0; index < requiredHash.length; index++) difference |= requiredHash[index] ^ actualHash[index];
  return difference === 0;
}

export function builtinPassword(env) {
  const password = env.KITCHEN_ACCESS_PASSWORD;
  if (typeof password !== 'string' || password.length < 16) {
    throw new ApiError(503, 'ورود خصوصی سایت هنوز تنظیم نشده است.');
  }
  return password;
}

// Keyed by the session token, which is never stored, so the database cannot be used to guess the password.
export async function builtinBinding(env, token) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(builtinPassword(env))));
}

export function checkOrigin(request, url) {
  const origin = request.headers.get('Origin');
  if ((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    throw new ApiError(403, 'مبدأ درخواست معتبر نیست.');
  }
}

export function readCookie(request, name) {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return '';
}

async function sessionUser(request, env) {
  const token = readCookie(request, sessionCookie);
  if (!/^[\w-]{43}$/.test(token) || !env.DB) return null;
  const tokenHash = await sha256(token);
  let row;
  try {
    row = await env.DB.prepare(`SELECT s.user_id, s.binding, u.id, u.name, u.role, u.salt, u.household
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).bind(tokenHash, seconds()).first();
  } catch (error) {
    // Basic sign-in must keep working if the account tables are unavailable.
    console.error('Session lookup failed:', error?.message);
    return null;
  }
  if (!row) return null;
  if (row.user_id === null) {
    if (!await secretsMatch(row.binding, await builtinBinding(env, token))) return null;
    return { id: null, name: builtinName, role: 'admin', household: 'home', builtin: true, tokenHash };
  }
  if (!row.id || row.binding !== row.salt) return null;
  return { id: row.id, name: row.name, role: row.role, household: row.household, builtin: false, tokenHash };
}

async function basicUser(request, env) {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Basic ') || header.length > 1024 || readCookie(request, signedOutCookie)) return null;
  let credentials = '';
  try {
    credentials = new TextDecoder('utf-8', { fatal: true })
      .decode(Uint8Array.from(atob(header.slice(6)), (value) => value.charCodeAt(0)));
  } catch {
    // Malformed credentials use the same sign-in response.
  }
  if (!await secretsMatch(credentials, `${builtinName}:${builtinPassword(env)}`)) return null;
  return { id: null, name: builtinName, role: 'admin', household: 'home', builtin: true, tokenHash: null };
}

// A signed-in person wins over cached Basic credentials, so a member is not shown as the built-in admin.
export async function identify(request, env) {
  builtinPassword(env);
  return await sessionUser(request, env) ?? await basicUser(request, env);
}

/** Whether an admin currently lets strangers create an account. Anything unclear means no. */
export async function signupOpen(env) {
  try {
    return (await env.DB.prepare('SELECT signup FROM account_settings WHERE id = 1').first())?.signup === 1;
  } catch {
    return false;
  }
}

async function refusal(request, env, url) {
  const accept = request.headers.get('Accept') ?? '';
  const mode = request.headers.get('Sec-Fetch-Mode');
  const api = url.pathname.startsWith('/api/');
  if (!api && ['GET', 'HEAD'].includes(request.method) && (mode === 'navigate' || accept.includes('text/html'))) {
    return loginPage(request, url, { signup: await signupOpen(env) });
  }
  // No WWW-Authenticate header, ever: it is what makes a browser open its own password popup.
  const headers = { 'Cache-Control': 'no-store' };
  if (api) return Response.json({ error: 'برای ادامه دوباره وارد شوید.' }, { status: 401, headers });
  return new Response('Sign in to Kitchen', { status: 401, headers });
}

export async function checkPrivateAccess(request, env, url) {
  if (env.KITCHEN_STANDALONE !== '1') return { user: null };
  const user = await identify(request, env);
  return user ? { user } : { response: await refusal(request, env, url) };
}
