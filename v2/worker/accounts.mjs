import { ApiError, badInput, flag, text } from '../server/validation.mjs';
import { askHousehold, householdPattern } from './household.mjs';
import { invitePage, loginPage, signupPage } from './login-page.mjs';
import {
  builtinBinding, builtinName, builtinPassword, checkOrigin, hex, identify, readCookie, seconds, secretsMatch,
  sessionCookie, sha256, signedOutCookie, signupOpen,
} from './private-access.mjs';

const iterations = 100_000; // The most Workers allows for PBKDF2.
const sessionSeconds = 30 * 86400;
const inviteSeconds = 7 * 86400;
const windowSeconds = 15 * 60;
// Failures allowed per 15 minutes. A blocked narrower limit does not count against the wider ones.
const pairLimit = 5;
const addressLimit = 30;
const nameLimit = 20;
const signupLimit = 5;
// Every account can hold its own database and use the site's AI quota.
const maxAccounts = 50;
const minPassword = 10;
const maxPassword = 200;
const wrongLogin = ['نام یا رمز درست نیست.', 'Wrong name or password.'];
const tooMany = ['تعداد تلاش‌ها زیاد است. ۱۵ دقیقهٔ دیگر دوباره تلاش کنید.', 'Too many attempts. Try again in 15 minutes.'];
const badInvite = ['این دعوت‌نامه معتبر نیست یا قبلاً استفاده شده. دعوت‌نامهٔ جدید بگیرید.', 'This invitation is invalid or already used. Ask for a new one.'];
const encoder = new TextEncoder();
const dummySalt = '0'.repeat(32);

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const random = (length) => crypto.getRandomValues(new Uint8Array(length));
const newToken = () => btoa(String.fromCharCode(...random(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const displayName = (value) => value.normalize('NFKC').replace(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '')
  .replace(/\s+/g, ' ').trim();
// One person, one key, whichever keyboard typed the name.
export const nameKey = (value) => displayName(value).replace(/\u200C/g, '')
  .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
  .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .toLowerCase();

async function hashPassword(password, salt, rounds = iterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bytes = Uint8Array.from(salt.match(/../g), (pair) => parseInt(pair, 16));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes, iterations: rounds }, key, 256));
}

async function newPassword(password) {
  const salt = hex(random(16));
  return { salt, hash: await hashPassword(password, salt) };
}

const validPassword = (value) => typeof value === 'string' && value.length >= minPassword && value.length <= maxPassword;

// Counting before checking the password means parallel guesses cannot slip past a limit.
async function attempt(env, key, now) {
  const stale = now - windowSeconds;
  const row = await env.DB.prepare(`INSERT INTO login_attempts (key, count, started_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN started_at <= ? THEN 1 ELSE count + 1 END,
      started_at = CASE WHEN started_at <= ? THEN excluded.started_at ELSE started_at END
    RETURNING count`).bind(key, now, stale, stale).first();
  return row.count;
}

const forget = (env, key) => env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key);
const refund = (env, key) => env.DB.prepare('UPDATE login_attempts SET count = MAX(count - 1, 0) WHERE key = ?').bind(key);

function clientAddress(request) {
  const address = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!address.includes(':')) return address;
  // One IPv6 customer usually holds a whole /64.
  const [head, tail] = address.toLowerCase().split('::');
  const parts = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : [];
    while (parts.length + rest.length < 8) parts.push('0');
    parts.push(...rest);
  }
  return parts.slice(0, 4).join(':');
}

async function loginKeys(request, key) {
  const address = await sha256('kitchen-address:' + clientAddress(request));
  const name = await sha256('kitchen-name:' + key);
  return { pair: `pair:${name}:${address}`, address: `address:${address}`, name: `name:${name}`, trust: `trust:${name}:${address}` };
}

async function limited(env, keys, now) {
  if (await attempt(env, keys.pair, now) > pairLimit) return true;
  if (await attempt(env, keys.address, now) > addressLimit) return true;
  // An address that signed in with this name before is not shut out by other people's failures.
  const trusted = await env.DB.prepare('SELECT key FROM login_attempts WHERE key = ? AND started_at > ?')
    .bind(keys.trust, now - sessionSeconds).first();
  return await attempt(env, keys.name, now) > nameLimit && !trusted;
}

// Returns the session cookie and the statements that store the session.
async function openSession(env, user) {
  const token = newToken();
  const now = seconds();
  const binding = user.id === null ? await builtinBinding(env, token) : user.salt;
  return {
    cookie: `${sessionCookie}=${token}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Lax`,
    statements: [
      env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      env.DB.prepare('INSERT INTO sessions (token_hash, user_id, binding, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .bind(await sha256(token), user.id, binding, now, now + sessionSeconds),
    ],
  };
}

const cleared = (name) => `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

function signedIn(cookie) {
  const headers = new Headers({ Location: '/', 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookie);
  headers.append('Set-Cookie', cleared(signedOutCookie));
  return new Response(null, { status: 303, headers });
}

async function readForm(request, url) {
  checkOrigin(request, url);
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    throw new ApiError(415, 'فرم معتبر نیست.');
  }
  const parts = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > 16_384) throw new ApiError(413, 'اندازهٔ درخواست بیش از حد مجاز است.');
    parts.push(chunk);
  }
  return new URLSearchParams(await new Blob(parts).text());
}

async function login(request, env, url) {
  const form = await readForm(request, url);
  const typed = (form.get('name') ?? '').slice(0, 100);
  const password = form.get('password') ?? '';
  const english = url.searchParams.get('lang') === 'en' ? 1 : 0;
  const key = nameKey(typed);
  const keys = await loginKeys(request, key);
  const signup = await signupOpen(env);
  const now = seconds();
  if (await limited(env, keys, now)) {
    return loginPage(request, url, { error: tooMany[english], name: typed, signup, status: 429, headers: { 'Retry-After': String(windowSeconds) } });
  }

  const row = key === builtinName ? null
    : await env.DB.prepare('SELECT id, password_hash, salt, iterations FROM users WHERE name_key = ?').bind(key).first();
  let user = null;
  if (key === builtinName) {
    // This public name skips the slow derivation, so a CPU limit cannot lock out the last way in.
    if (await secretsMatch(password, builtinPassword(env))) user = { id: null };
  } else {
    // Every other name costs one derivation, so timing does not show which names exist.
    const hash = await hashPassword(password.slice(0, 1000), row?.salt ?? dummySalt, row?.iterations);
    if (row && await secretsMatch(hash, row.password_hash)) user = row;
  }
  if (!user) return loginPage(request, url, { error: wrongLogin[english], name: typed, signup });

  const session = await openSession(env, user);
  const previous = readCookie(request, sessionCookie);
  await env.DB.batch([
    ...session.statements,
    env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(previous)),
    forget(env, keys.pair), refund(env, keys.address), refund(env, keys.name),
    env.DB.prepare('INSERT OR REPLACE INTO login_attempts (key, count, started_at) VALUES (?, 0, ?)').bind(keys.trust, now),
    env.DB.prepare("DELETE FROM login_attempts WHERE started_at <= ? AND (key NOT LIKE 'trust:%' OR started_at <= ?)")
      .bind(now - windowSeconds, now - sessionSeconds),
  ]);
  return signedIn(session.cookie);
}

const openInvite = (env, tokenHash) => env.DB.prepare(
  'SELECT name, name_key FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').bind(tokenHash, seconds()).first();

async function acceptInvite(request, env, url) {
  const form = await readForm(request, url);
  const token = form.get('token') ?? '';
  const password = form.get('password') ?? '';
  const english = url.searchParams.get('lang') === 'en' ? 1 : 0;
  const tokenHash = await sha256(token);
  const invite = await openInvite(env, tokenHash);
  const refuse = (message, status) => invitePage(request, url, { error: message, status, name: invite?.name, token: invite ? token : '' });
  if (!invite) return refuse(badInvite[english], 410);
  if (!validPassword(password)) {
    return refuse(['رمز باید بین ۱۰ تا ۲۰۰ نویسه باشد.', 'Use 10 to 200 characters.'][english], 400);
  }
  if (password !== form.get('repeat')) return refuse(['دو رمز یکی نیستند.', 'The passwords differ.'][english], 400);

  const { salt, hash } = await newPassword(password);
  const id = crypto.randomUUID();
  const now = seconds();
  // One transaction: only an unused, unexpired invite can create the account, and only once.
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO users (id, name, name_key, role, household, password_hash, salt, iterations, created_at)
      SELECT ?, name, name_key, role, CASE WHEN shared = 1 THEN 'home' ELSE ? END, ?, ?, ?, ? FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`)
      .bind(id, crypto.randomUUID(), hash, salt, iterations, now, tokenHash, now),
    env.DB.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').bind(now, tokenHash),
  ]);
  if (!await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first()) return refuse(badInvite[english], 410);
  const session = await openSession(env, { id, salt });
  await env.DB.batch(session.statements);
  return signedIn(session.cookie);
}

async function signup(request, env, url) {
  const form = await readForm(request, url);
  const english = url.searchParams.get('lang') === 'en' ? 1 : 0;
  if (!await signupOpen(env)) return signupPage(request, url, { open: false, status: 403 });
  const name = displayName((form.get('name') ?? '').slice(0, 200));
  const key = nameKey(name);
  const password = form.get('password') ?? '';
  const refuse = (message, status, headers) => signupPage(request, url, { error: message[english], name: name.slice(0, 40), status, headers });
  if (key.length < 2 || name.length > 40) return refuse(['نام باید ۲ تا ۴۰ حرف باشد.', 'Use a name of 2 to 40 letters.'], 400);
  if (!validPassword(password)) return refuse(['رمز باید بین ۱۰ تا ۲۰۰ نویسه باشد.', 'Use 10 to 200 characters.'], 400);
  if (password !== form.get('repeat')) return refuse(['دو رمز یکی نیستند.', 'The passwords differ.'], 400);
  const now = seconds();
  if (await attempt(env, 'signup:' + await sha256('kitchen-address:' + clientAddress(request)), now) > signupLimit) {
    return refuse(tooMany, 429, { 'Retry-After': String(windowSeconds) });
  }
  const id = crypto.randomUUID();
  const { salt, hash } = await newPassword(password);
  // One statement: the switch, the limit and the free name are checked again as the account is written.
  const { meta } = await env.DB.prepare(`INSERT OR IGNORE INTO users (id, name, name_key, role, household, password_hash, salt, iterations, created_at)
    SELECT ?, ?, ?, 'member', ?, ?, ?, ?, ? WHERE ? != ?
      AND EXISTS (SELECT 1 FROM account_settings WHERE id = 1 AND signup = 1)
      AND (SELECT COUNT(*) FROM users) < ?
      AND NOT EXISTS (SELECT 1 FROM invites WHERE name_key = ? AND used_at IS NULL AND expires_at > ?)`)
    .bind(id, name, key, crypto.randomUUID(), hash, salt, iterations, now, key, builtinName, maxAccounts, key, now).run();
  if (!meta.changes) {
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    return n >= maxAccounts ? refuse(['در حال حاضر امکان ساخت حساب جدید وجود ندارد.', 'There is no room for new accounts right now.'], 403)
      : refuse(['این نام قبلاً ثبت شده است. نام دیگری انتخاب کنید.', 'That name is taken. Choose another.'], 409);
  }
  const session = await openSession(env, { id, salt });
  await env.DB.batch(session.statements);
  return signedIn(session.cookie);
}

// The sign-in, sign-up and invitation pages: the only account routes open to strangers.
export async function publicAccountRoute(request, env, url) {
  if (env.KITCHEN_STANDALONE !== '1' || !['/login', '/invite', '/signup'].includes(url.pathname)) return null;
  builtinPassword(env);
  const read = ['GET', 'HEAD'].includes(request.method);
  if (!read && request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  if (url.pathname === '/invite') return read ? invitePage(request, url) : acceptInvite(request, env, url);
  if (!read) return url.pathname === '/signup' ? signup(request, env, url) : login(request, env, url);
  if (!await identify(request, env)) {
    const open = await signupOpen(env);
    return url.pathname === '/signup' ? signupPage(request, url, { open, status: open ? 200 : 403 }) : loginPage(request, url, { signup: open });
  }
  return new Response(null, { status: 303, headers: { Location: '/', 'Cache-Control': 'no-store' } });
}

function requireAdmin(user) {
  if (user.role !== 'admin') throw new ApiError(403, 'این کار فقط برای مدیر آشپزخانه است.');
}

async function members(env) {
  const [users, invites, signup] = await Promise.all([
    env.DB.prepare('SELECT id, name, role, household, created_at FROM users ORDER BY created_at, name').all(),
    env.DB.prepare('SELECT name, role, shared, expires_at FROM invites WHERE used_at IS NULL AND expires_at > ? ORDER BY name')
      .bind(seconds()).all(),
    signupOpen(env),
  ]);
  return {
    signup,
    members: users.results.map((row) => ({ id: row.id, name: row.name, role: row.role, shared: row.household === 'home', createdAt: row.created_at })),
    invites: invites.results.map((row) => ({ name: row.name, role: row.role, shared: row.shared === 1, expiresAt: row.expires_at })),
  };
}

async function createInvite(env, url, user, body) {
  const name = displayName(text(body.name, 'نام', { limit: 40 }));
  const key = nameKey(name);
  const role = body.role ?? 'member';
  // New people get their own empty kitchen unless this is asked for.
  const shared = flag(body.shared, 'آشپزخانهٔ مشترک', false);
  if (key.length < 2) throw badInput('نام دست‌کم دو حرف باشد.');
  if (!['admin', 'member'].includes(role)) throw badInput('نقش معتبر نیست.');
  if (role === 'admin' && !shared) throw badInput('مدیر باید عضو همین آشپزخانه باشد.');
  if (key === builtinName || await env.DB.prepare('SELECT id FROM users WHERE name_key = ?').bind(key).first()) {
    throw new ApiError(409, 'این نام قبلاً ثبت شده است.');
  }
  const token = newToken();
  const now = seconds();
  await env.DB.batch([
    // A new link for a name replaces the earlier one.
    env.DB.prepare('DELETE FROM invites WHERE name_key = ? OR used_at IS NOT NULL OR expires_at <= ?').bind(key, now),
    env.DB.prepare('INSERT INTO invites (token_hash, name, name_key, role, shared, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256(token), name, key, role, Number(shared), user.id, now + inviteSeconds),
  ]);
  return { name, role, shared, expiresAt: now + inviteSeconds, url: `${url.origin}/invite#t=${token}&n=${encodeURIComponent(name)}` };
}

async function setSignup(env, body) {
  const open = flag(body.open, 'ساخت حساب');
  if (open === undefined) throw badInput('وضعیت ساخت حساب مشخص نیست.');
  await env.DB.prepare('INSERT INTO account_settings (id, signup) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET signup = excluded.signup')
    .bind(Number(open)).run();
}

// The built-in admin lives outside these tables, so removing people never removes the last way in.
async function remove(env, url, user, body) {
  if (body.invite !== undefined) {
    await env.DB.prepare('DELETE FROM invites WHERE name_key = ?').bind(nameKey(text(body.invite, 'نام', { limit: 40 }))).run();
    return;
  }
  const id = text(body.id, 'شناسهٔ عضو', { limit: 80 });
  if (id === user.id) throw badInput('نمی‌توانید حساب خودتان را حذف کنید.');
  const removed = await env.DB.prepare('SELECT household FROM users WHERE id = ?').bind(id).first();
  if (!removed) throw new ApiError(404, 'عضو پیدا نشد.');
  const separate = householdPattern.test(removed.household ?? '') ? removed.household : null;
  await env.DB.batch([
    // Their bot stops answering with their account.
    env.DB.prepare('DELETE FROM telegram_routes WHERE household = ?').bind(separate),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    env.DB.prepare('DELETE FROM invites WHERE created_by = ?').bind(id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  if (separate && env.HOUSEHOLDS) {
    await askHousehold(env, separate, 'user', new Request(url.origin + '/api/telegram/unlink', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }));
  }
}

async function changePassword(request, env, user, body) {
  if (user.builtin) throw badInput('رمز kitchen از تنظیمات سرور عوض می‌شود.');
  if (!validPassword(body.next)) throw badInput('رمز باید بین ۱۰ تا ۲۰۰ نویسه باشد.');
  const key = `change:${user.id}`;
  if (await attempt(env, key, seconds()) > pairLimit) throw new ApiError(429, tooMany[0]);
  const row = await env.DB.prepare('SELECT password_hash, salt, iterations FROM users WHERE id = ?').bind(user.id).first();
  const current = typeof body.current === 'string' ? body.current.slice(0, 1000) : '';
  if (!await secretsMatch(await hashPassword(current, row.salt, row.iterations), row.password_hash)) {
    throw new ApiError(403, 'رمز فعلی درست نیست.');
  }
  const { salt, hash } = await newPassword(body.next);
  const session = await openSession(env, { id: user.id, salt });
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, salt = ?, iterations = ? WHERE id = ?').bind(hash, salt, iterations, user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    ...session.statements,
    forget(env, key),
  ]);
  return session.cookie;
}

const methods = new Map([
  ['/api/me', 'GET'], ['/api/members', 'GET'], ['/api/members/remove', 'POST'],
  ['/api/invites', 'POST'], ['/api/signup', 'POST'], ['/api/password', 'POST'], ['/api/logout', 'POST'],
]);

// Signed-in account routes. `user` comes from checkPrivateAccess.
export async function accountApi(request, env, url, user, readJson) {
  const method = methods.get(url.pathname);
  if (!method) return null;
  if (env.KITCHEN_STANDALONE !== '1') {
    return json({ error: 'حساب کاربری در این نسخه پشتیبانی نمی‌شود.', supported: false }, 404);
  }
  if (request.method !== method) return json({ error: 'این روش درخواست پشتیبانی نمی‌شود.' }, 405, { Allow: method });
  switch (url.pathname) {
    case '/api/me': return json({ name: user.name, role: user.role, shared: user.household === 'home', builtin: user.builtin });
    case '/api/members':
      requireAdmin(user);
      return json(await members(env));
    case '/api/invites':
      requireAdmin(user);
      return json(await createInvite(env, url, user, await readJson()));
    case '/api/signup':
      requireAdmin(user);
      await setSignup(env, await readJson());
      return json({ ok: true });
    case '/api/members/remove':
      requireAdmin(user);
      await remove(env, url, user, await readJson());
      return json({ ok: true });
    case '/api/password': {
      const cookie = await changePassword(request, env, user, await readJson());
      return json({ ok: true }, 200, { 'Set-Cookie': cookie });
    }
    case '/api/logout': {
      checkOrigin(request, url);
      if (user.tokenHash) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run();
      const response = json({ ok: true });
      response.headers.append('Set-Cookie', cleared(sessionCookie));
      response.headers.append('Set-Cookie', `${signedOutCookie}=1; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
      return response;
    }
  }
}
