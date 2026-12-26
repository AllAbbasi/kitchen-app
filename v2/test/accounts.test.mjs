import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from '../worker/index.mjs';

const host = 'https://kitchen.example';
const master = 'test-only-kitchen-password';
const password = 'a-long-member-password';
const basic = 'Basic ' + btoa('kitchen:' + master);

function fixture(t, extra = {}) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of ['0014_accounts', '0015_households', '0017_telegram_routes']) {
    sql.exec(readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), 'utf8'));
  }
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      function bind(...args) {
        const all = () => ({ results: stmt.all(...args) });
        return {
          first: async () => stmt.get(...args) ?? null, all: async () => all(),
          run: () => stmt.columns().length ? all() : { meta: stmt.run(...args), results: [] },
        };
      }
      return { ...bind(), bind };
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const assets = [];
  const env = {
    DB, KITCHEN_STANDALONE: '1', KITCHEN_ACCESS_PASSWORD: master,
    ASSETS: { async fetch(request) { assets.push(request); return new Response('private app', { headers: { 'Content-Type': 'text/html' } }); } },
    ...extra,
  };

  const send = (path, options = {}) => worker.fetch(new Request(host + path, options), env);
  // A browser request: cookies, fetch metadata and, for changes, this site's Origin.
  function browser(path, { cookie, body, form, headers = {}, ip = '203.0.113.5' } = {}) {
    const post = body !== undefined || form !== undefined;
    return send(path, {
      method: post ? 'POST' : 'GET',
      headers: {
        'Sec-Fetch-Mode': form || path === '/' ? 'navigate' : 'cors', 'CF-Connecting-IP': ip,
        ...(post && { Origin: host, 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' }),
        ...(cookie && { Cookie: cookie }), ...headers,
      },
      body: form ? new URLSearchParams(form).toString() : body && JSON.stringify(body),
    });
  }
  const login = (name, secret, options) => browser('/login', { form: { name, password: secret }, ...options });
  const cookieOf = response => response.headers.getSetCookie().find(value => value.startsWith('__Host-kitchen_session=')).split(';')[0];
  async function adminCookie() {
    const response = await login('kitchen', master);
    assert.equal(response.status, 303);
    return cookieOf(response);
  }
  async function invite(cookie, name, role, shared = role === 'admin') {
    const response = await browser('/api/invites', { cookie, body: { name, role, shared } });
    assert.equal(response.status, 200);
    const link = new URL((await response.json()).url);
    assert.equal(link.origin + link.pathname, host + '/invite');
    assert.equal(link.search, '');
    return new URLSearchParams(link.hash.slice(1)).get('t');
  }
  const accept = (token, secret = password, repeat = secret) =>
    browser('/invite', { form: { token, password: secret, repeat } });
  async function member(name = 'سارا', role) {
    const admin = await adminCookie();
    const response = await accept(await invite(admin, name, role));
    assert.equal(response.status, 303);
    return { admin, cookie: cookieOf(response) };
  }
  const me = async cookie => {
    const response = await browser('/api/me', { cookie });
    return response.status === 200 ? response.json() : response.status;
  };
  const age = seconds => {
    sql.prepare('UPDATE login_attempts SET started_at = started_at - ?').run(seconds);
  };
  return { env, sql, assets, send, browser, login, cookieOf, adminCookie, invite, accept, member, me, age };
}

test('strangers get a login page or a 401 and no private bytes', async t => {
  const { send, browser, assets, sql } = fixture(t);
  for (const path of ['/', '/?lang=en', '/anything']) {
    const response = await send(path, { headers: { Accept: 'text/html,application/xhtml+xml' } });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('WWW-Authenticate'), null);
    assert.equal(response.headers.get('Referrer-Policy'), 'same-origin');
    assert.match(response.headers.get('Content-Security-Policy'), /form-action 'self'/);
    assert.doesNotMatch(response.headers.get('Content-Security-Policy'), /script-src/);
    const html = await response.text();
    assert.match(html, /<form method="post" action="\/login/);
    assert.doesNotMatch(html, /<script|private app/);
  }
  for (const path of ['/api/state', '/api/me', '/api/members', '/api/recipes', '/api/telegram']) {
    const response = await browser(path);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('WWW-Authenticate'), null);
    assert.ok((await response.json()).error);
    assert.equal((await send(path)).headers.get('WWW-Authenticate'), null);
  }
  for (const path of ['/api/op', '/api/invites', '/api/members/remove', '/api/password', '/api/logout']) {
    assert.equal((await browser(path, { body: { op: 'inv.add', name: 'x' } })).status, 401);
  }
  for (const path of ['/assets/app.js', '/fonts/other.woff2', '/_catalogue/index.json']) {
    assert.equal((await send(path)).status, 401);
  }
  assert.equal(assets.length, 0);
  // Only the two fonts of the sign-in page are public, and nothing of the visitor's goes with the request.
  assert.equal((await send('/fonts/Vazirmatn.woff2?x=1', { headers: { Cookie: 'a=b', Authorization: 'Basic c2VjcmV0' } })).status, 200);
  assert.equal(assets[0].url, host + '/fonts/Vazirmatn.woff2');
  assert.equal(assets[0].headers.get('Cookie'), null);
  assert.equal(assets[0].headers.get('Authorization'), null);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM users').get().n, 0);
});

test('the built-in admin signs in on the page with safe cookie flags; Basic still works', async t => {
  const { login, me, cookieOf, send, browser, sql, env } = fixture(t);
  const response = await login('Kitchen', master);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Location'), '/');
  const set = response.headers.getSetCookie().find(value => value.startsWith('__Host-kitchen_session='));
  for (const flag of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=2592000']) assert.ok(set.includes(flag), flag);
  assert.doesNotMatch(set, /Domain/);
  const cookie = cookieOf(response);
  assert.deepEqual(await me(cookie), { name: 'kitchen', role: 'admin', shared: true, builtin: true });
  assert.equal((await browser('/', { cookie })).status, 200);
  assert.equal((await send('/api/me', { headers: { Authorization: basic } })).status, 200);
  assert.equal((await send('/api/health', { headers: { Authorization: basic } })).status, 200);
  const stored = JSON.stringify(sql.prepare('SELECT * FROM sessions').all());
  assert.ok(!stored.includes(cookie.split('=')[1]));
  assert.ok(!stored.includes(master));
  assert.ok(!stored.includes(createHash('sha256').update(master).digest('hex')));
  // No account tables yet (migration not applied): scripts still get in.
  env.DB = { prepare() { throw new Error('no such table'); } };
  t.mock.method(console, 'error', () => {});
  assert.equal((await send('/api/health', { headers: { Authorization: basic, Cookie: cookie } })).status, 200);
});

test('changing the built-in password ends its sessions', async t => {
  const { env, adminCookie, me } = fixture(t);
  const cookie = await adminCookie();
  env.KITCHEN_ACCESS_PASSWORD = 'another-long-kitchen-password';
  assert.equal(await me(cookie), 401);
});

test('wrong password and unknown name look the same; forged, expired and revoked sessions fail', async t => {
  const { login, member, me, sql, browser } = fixture(t);
  const { cookie } = await member();
  const pages = [];
  for (const [name, secret] of [['سارا', 'wrong-password-here'], ['nobody', password], ['kitchen', password], ['سارا', '']]) {
    const response = await login(name, secret);
    assert.equal(response.status, 401);
    assert.equal(response.headers.getSetCookie().length, 0);
    const html = await response.text();
    assert.ok(html.includes('نام یا رمز درست نیست.'));
    pages.push(html.replace(/name="name"[^>]*value="[^"]*"/, ''));
  }
  assert.equal(new Set(pages).size, 1);
  assert.doesNotMatch(await (await login('"><script>alert(1)</script>', 'x')).text(), /<script>alert/);
  assert.equal(await me('__Host-kitchen_session=' + 'A'.repeat(43)), 401);
  assert.equal(await me(cookie.replace('__Host-', '')), 401);
  assert.equal((await me(cookie)).name, 'سارا');
  sql.exec('UPDATE sessions SET expires_at = 1');
  assert.equal(await me(cookie), 401);
  const again = await login(' سارا ', password);
  assert.equal(again.status, 303);
  const fresh = again.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await browser('/api/logout', { cookie: fresh, body: {} })).status, 200);
  assert.equal(await me(fresh), 401);
});

test('signing out also silences Basic credentials cached by that browser, until the next sign-in', async t => {
  const { browser, login, send } = fixture(t);
  const headers = { Authorization: basic };
  const out = await browser('/api/logout', { headers, body: {} });
  const marker = out.headers.getSetCookie().find(value => value.startsWith('__Host-kitchen_signed_out=1')).split(';')[0];
  assert.equal((await browser('/api/me', { headers, cookie: marker })).status, 401);
  assert.equal((await send('/api/me', { headers })).status, 200);
  const back = await login('kitchen', master, { cookie: marker });
  assert.ok(back.headers.getSetCookie().some(value => value.startsWith('__Host-kitchen_signed_out=;') && value.includes('Max-Age=0')));
});

test('a member session wins over cached Basic and cannot use admin endpoints', async t => {
  const { member, browser, me } = fixture(t);
  const { cookie } = await member();
  assert.equal((await me(cookie)).role, 'member');
  const headers = { Authorization: basic };
  assert.equal((await (await browser('/api/me', { cookie, headers })).json()).role, 'member');
  assert.equal((await browser('/api/members', { cookie })).status, 403);
  assert.equal((await browser('/api/invites', { cookie, body: { name: 'x2', role: 'admin' } })).status, 403);
  assert.equal((await browser('/api/members/remove', { cookie, body: { id: 'anything' } })).status, 403);
});

test('rate limits block guessing, recover, and leave a known address and Basic working', async t => {
  const { member, login, age, send, sql } = fixture(t);
  await member();
  const guess = (ip, name = 'سارا') => login(name, 'wrong-password-here', { ip });
  for (let i = 0; i < 5; i++) assert.equal((await guess('198.51.100.1')).status, 401);
  const blocked = await login('سارا', password, { ip: '198.51.100.1' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '900');
  // Guessing from many addresses fills the per-name limit for new addresses only.
  for (let ip = 2; ip < 8; ip++) for (let i = 0; i < 5; i++) await guess('198.51.100.' + ip);
  assert.equal((await login('سارا', password, { ip: '192.0.2.77' })).status, 429);
  // member() accepted the invitation from 203.0.113.5 without a password login, so sign in once from a home address first.
  age(901);
  assert.equal((await login('سارا', password, { ip: '192.0.2.10' })).status, 303);
  for (let ip = 20; ip < 26; ip++) for (let i = 0; i < 5; i++) await guess('198.51.100.' + ip);
  assert.equal((await login('سارا', password, { ip: '192.0.2.11' })).status, 429);
  assert.equal((await login('سارا', password, { ip: '192.0.2.10' })).status, 303);
  assert.equal((await send('/api/me', { headers: { Authorization: basic } })).status, 200);
  age(901);
  assert.equal((await login('سارا', password, { ip: '192.0.2.11' })).status, 303);
  assert.doesNotMatch(JSON.stringify(sql.prepare('SELECT * FROM login_attempts').all()), /192\.0\.2|198\.51/);
});

test('one address is limited across names, and IPv6 counts by /64', async t => {
  const { login } = fixture(t);
  for (let i = 0; i < 30; i++) assert.equal((await login('name' + i, 'wrong', { ip: '2001:db8:1:2::' + (i + 1) })).status, 401);
  assert.equal((await login('kitchen', master, { ip: '2001:db8:1:2:ffff::9' })).status, 429);
  assert.equal((await login('kitchen', master, { ip: '2001:db8:1:3::1' })).status, 303);
});

test('invitations work once, expire, are replaced, and keep the token out of requests', async t => {
  const { adminCookie, invite, accept, browser, sql, send, login } = fixture(t);
  const admin = await adminCookie();
  const page = await send('/invite');
  assert.equal(page.status, 200);
  const html = await page.text();
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.ok(page.headers.get('Content-Security-Policy')
    .includes(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`));

  const first = await invite(admin, 'Sara');
  const second = await invite(admin, 'sara');
  assert.equal((await accept(first)).status, 410);
  assert.equal((await accept(second, 'short')).status, 400);
  assert.equal((await accept(second, password, password + 'x')).status, 400);
  assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM invites').all()).includes(second));
  const results = await Promise.all([accept(second), accept(second, 'a-different-long-password')]);
  assert.deepEqual(results.map(response => response.status).sort(), [303, 410]);
  assert.equal((await accept(second)).status, 410);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
  const user = sql.prepare('SELECT * FROM users').get();
  assert.equal(user.iterations, 100000);
  assert.ok(!JSON.stringify(user).includes(password));

  const late = await invite(admin, 'Reza');
  sql.exec('UPDATE invites SET expires_at = 1 WHERE used_at IS NULL');
  assert.equal((await accept(late)).status, 410);
  assert.equal((await accept('')).status, 410);
  assert.equal((await login('reza', password)).status, 401);
  for (const name of ['SARA', 'Kitchen', 'KITCHEN ', 'kit\u200Bchen']) {
    assert.equal((await browser('/api/invites', { cookie: admin, body: { name } })).status, 409, name);
  }
  for (const body of [{ name: 'x' }, { name: '' }, { name: 'ok', role: 'owner' }, {}]) {
    assert.equal((await browser('/api/invites', { cookie: admin, body })).status, 400);
  }
});

test('other sites cannot sign in or change anything', async t => {
  const { adminCookie, browser, sql, assets } = fixture(t);
  const cookie = await adminCookie();
  for (const headers of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    for (const [path, options] of [
      ['/login', { form: { name: 'kitchen', password: master } }],
      ['/invite', { form: { token: 'x', password, repeat: password } }],
      ['/api/logout', { cookie, body: {} }],
      ['/api/invites', { cookie, body: { name: 'evil', role: 'admin' } }],
      ['/api/members/remove', { cookie, body: { id: 'x' } }],
      ['/api/password', { cookie, body: {} }],
      ['/api/op', { cookie, body: { op: 'inv.add' } }],
    ]) {
      const response = await browser(path, { ...options, headers });
      assert.equal(response.status, 403, path);
      assert.equal(response.headers.getSetCookie().length, 0);
    }
  }
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM sessions').get().n, 1);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM invites').get().n, 0);
  assert.equal(assets.length, 0);
});

test('removing a member ends their sessions and invitations; nobody removes themselves', async t => {
  const { member, browser, me, login, invite, accept, send } = fixture(t);
  const { admin, cookie } = await member('Nima', 'admin');
  const theirs = await invite(cookie, 'friend', 'admin');
  const list = await (await browser('/api/members', { cookie: admin })).json();
  assert.deepEqual(list.members.map(row => [row.name, row.role]), [['Nima', 'admin']]);
  assert.deepEqual(list.invites.map(row => row.name), ['friend']);
  assert.doesNotMatch(JSON.stringify(list), /hash|salt/);
  const { id } = list.members[0];
  assert.equal((await browser('/api/members/remove', { cookie, body: { id } })).status, 400);
  assert.equal((await browser('/api/members/remove', { cookie: admin, body: { id } })).status, 200);
  assert.equal(await me(cookie), 401);
  assert.equal((await login('nima', password)).status, 401);
  assert.equal((await accept(theirs)).status, 410);
  await invite(admin, 'pending');
  assert.equal((await browser('/api/members/remove', { cookie: admin, body: { invite: 'Pending' } })).status, 200);
  assert.deepEqual((await (await browser('/api/members', { cookie: admin })).json()).invites, []);
  assert.equal((await send('/api/members', { headers: { Authorization: basic } })).status, 200);
});

test('changing your own password ends your other sessions', async t => {
  const { member, login, cookieOf, browser, me, adminCookie } = fixture(t);
  const { cookie } = await member();
  const other = cookieOf(await login('سارا', password));
  const change = body => browser('/api/password', { cookie, body });
  assert.equal((await change({ current: 'nope', next: 'the-next-long-password' })).status, 403);
  assert.equal((await change({ current: password, next: 'short' })).status, 400);
  const done = await change({ current: password, next: 'the-next-long-password' });
  assert.equal(done.status, 200);
  assert.equal(await me(cookie), 401);
  assert.equal(await me(other), 401);
  assert.equal((await me(cookieOf(done))).name, 'سارا');
  assert.equal((await login('سارا', password)).status, 401);
  assert.equal((await login('سارا', 'the-next-long-password')).status, 303);
  const admin = await adminCookie();
  assert.equal((await browser('/api/password', { cookie: admin, body: { current: master, next: password } })).status, 400);
});

test('the hosted variant has no login and says accounts are unsupported', async t => {
  const { send, assets } = fixture(t, { KITCHEN_STANDALONE: undefined });
  for (const [path, method] of [['/api/me', 'GET'], ['/api/members', 'GET'], ['/api/invites', 'POST'], ['/api/logout', 'POST']]) {
    const response = await send(path, { method });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).supported, false);
  }
  assert.equal(await (await send('/login')).text(), 'private app');
  assert.equal(await (await send('/')).text(), 'private app');
  assert.equal(assets.length, 2);
});

test('nothing opens while the built-in password is missing', async t => {
  const { send, login } = fixture(t, { KITCHEN_ACCESS_PASSWORD: 'short' });
  for (const path of ['/', '/login', '/invite', '/api/me']) assert.equal((await send(path)).status, 503);
  assert.equal((await login('kitchen', 'short')).status, 503);
});

test('strangers can create an account only while an admin allows it, and get their own kitchen', async t => {
  const { browser, adminCookie, accept, invite, sql, me, cookieOf, login } = fixture(t);
  const join = (name, extra = {}, options) => browser('/signup', { form: { name, password, repeat: password, ...extra }, ...options });
  assert.equal((await browser('/signup')).status, 403);
  assert.equal((await join('Mina')).status, 403);
  assert.doesNotMatch(await (await browser('/')).text(), /\/signup/);

  const admin = await adminCookie();
  assert.equal((await browser('/api/signup', { cookie: admin, body: {} })).status, 400);
  assert.equal((await browser('/api/signup', { cookie: admin, body: { open: true } })).status, 200);
  assert.equal((await (await browser('/api/members', { cookie: admin })).json()).signup, true);
  assert.match(await (await browser('/')).text(), /href="\/signup"/);
  assert.equal((await browser('/signup')).status, 200);

  const made = await join('Mina');
  assert.equal(made.status, 303);
  const cookie = cookieOf(made);
  assert.deepEqual(await me(cookie), { name: 'Mina', role: 'member', shared: false, builtin: false });
  assert.match(sql.prepare('SELECT household FROM users').get().household, /^[0-9a-f-]{36}$/);
  assert.equal((await browser('/api/signup', { cookie, body: { open: false } })).status, 403);
  assert.equal((await login('mina', password)).status, 303);

  await invite(admin, 'Reserved');
  for (const [index, [name, extra, status]] of [['MINA', {}, 409], ['kitchen', {}, 409], ['reserved', {}, 409], ['x', {}, 400],
    ['Omid', { password: 'short', repeat: 'short' }, 400], ['Omid', { repeat: password + 'x' }, 400]].entries()) {
    assert.equal((await join(name, extra, { ip: '198.51.100.' + index })).status, status, name);
  }
  assert.equal((await join('evil', {}, { headers: { Origin: 'https://evil.example' } })).status, 403);
  // One address cannot fill the site with accounts.
  const many = [];
  for (let i = 0; i < 7; i++) many.push((await join('guest' + i, {}, { ip: '192.0.2.9' })).status);
  assert.deepEqual(many, [303, 303, 303, 303, 303, 429, 429]);

  await browser('/api/signup', { cookie: admin, body: { open: false } });
  assert.equal((await join('Late')).status, 403);
  assert.equal((await me(cookie)).name, 'Mina');
  assert.equal((await accept(await invite(admin, 'Friend'))).status, 303);
});

test('new accounts stop at the limit', async t => {
  const { browser, adminCookie, sql } = fixture(t);
  await browser('/api/signup', { cookie: await adminCookie(), body: { open: true } });
  const add = sql.prepare("INSERT INTO users (id, name, name_key, role, household, password_hash, salt, iterations, created_at) VALUES (?, ?, ?, 'member', 'x', 'x', 'x', 1, 1)");
  for (let i = 0; i < 50; i++) add.run('id' + i, 'n' + i, 'n' + i);
  assert.equal((await browser('/signup', { form: { name: 'Mina', password, repeat: password } })).status, 403);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM users').get().n, 50);
});
