import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPlanner } from '../scripts/build-planner.mjs';
import { plannerFiles } from '../scripts/planner-assets.mjs';
import worker from '../worker/index.mjs';

const host = 'https://kitchen.example';
const routes = [
  '/plan/', '/plan/planner.js', '/plan/planner.css', '/plan/two-dinners.webp',
  '/plan/Vazirmatn.woff2', '/plan/Vazirmatn-Bold.woff2',
];

function fixture() {
  const requests = [];
  const env = {
    KITCHEN_STANDALONE: '1',
    KITCHEN_ACCESS_PASSWORD: 'test-only-kitchen-password',
    ASSETS: {
      async fetch(request) {
        requests.push(request);
        return new Response('planner', { headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'never-forward' } });
      },
    },
  };
  return { env, requests };
}

test('the standalone planner build contains just the six named resources and no API paths', async t => {
  const client = mkdtempSync(path.join(tmpdir(), 'kitchen-plan-test-'));
  t.after(() => rmSync(client, { recursive: true, force: true }));
  await buildPlanner(fileURLToPath(new URL('..', import.meta.url)), client);
  const dir = path.join(client, 'plan');
  assert.deepEqual([...plannerFiles.keys()].sort(), [...routes].sort());
  assert.deepEqual(readdirSync(dir).sort(), [...plannerFiles.values()].sort());
  const source = file => readFileSync(path.join(dir, file), 'utf8');
  const page = source('index.html');
  for (const file of ['planner.js', 'planner.css', 'Vazirmatn.woff2', 'Vazirmatn-Bold.woff2']) {
    assert.ok(page.includes('./' + file));
  }
  assert.doesNotMatch(page + source('planner.js') + source('planner.css'), /\/api\/|\/_catalogue\/|\/recipe-images\/|\/fonts\//u);
});

test('public planner accepts only GET and HEAD without forwarding private headers or query data', async () => {
  const { env, requests } = fixture();
  for (const method of ['GET', 'HEAD']) {
    const redirect = await worker.fetch(new Request(host + '/plan?lang=en', { method }), env);
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('Location'), '/plan/?lang=en');
    for (const pathname of routes) {
      const response = await worker.fetch(new Request(host + pathname + '?cache=1', {
        method, headers: { Authorization: 'Basic private', Cookie: 'private' },
      }), env);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), method === 'GET' ? 'planner' : '');
      assert.equal(response.headers.get('Set-Cookie'), null);
      assert.match(response.headers.get('Content-Security-Policy'), /connect-src 'none'/);
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
      const forwarded = requests.at(-1);
      assert.equal(forwarded.method, method);
      assert.equal(forwarded.url, host + pathname);
      assert.equal(forwarded.headers.has('Authorization'), false);
      assert.equal(forwarded.headers.has('Cookie'), false);
    }
  }
  assert.equal(requests.length, 2 * routes.length);
});

test('planner routes cannot expose household assets, the catalogue or any API', async () => {
  const { env, requests } = fixture();
  for (const pathname of ['/plan/index.html', '/plan/main.tsx', '/plan/planner.js.map', '/plan//planner.js',
    '/plan/%70lanner.js', '/plan/extra.css', '/plan/api/state', '/plan/_catalogue/index.json']) {
    assert.equal((await worker.fetch(new Request(host + pathname), env)).status, 404);
  }
  for (const pathname of ['/', '/api/health', '/api/state', '/api/prices', '/fonts/Vazirmatn.woff2', '/_catalogue/index.json',
    '/plan/../api/state', '/plan/%2e%2e/_catalogue/index.json', '/plan%2Fplanner.js', '/planner.js', '/assets/app.js']) {
    assert.equal((await worker.fetch(new Request(host + pathname), env)).status, 401);
  }
  for (const pathname of ['/plan', ...routes]) {
    assert.equal((await worker.fetch(new Request(host + pathname, { method: 'POST' }), env)).status, 404);
    assert.equal((await worker.fetch(new Request(host + pathname), { ...env, KITCHEN_STANDALONE: undefined })).status, 404);
  }
  const auth = 'Basic ' + btoa('kitchen:' + env.KITCHEN_ACCESS_PASSWORD);
  const direct = await worker.fetch(new Request(host + '/_catalogue/index.json', { headers: { Authorization: auth } }), env);
  assert.equal(direct.status, 404);
  assert.equal(requests.length, 0);
});

test('a missing public file never redirects to the household', async () => {
  const { env } = fixture();
  env.ASSETS.fetch = () => Response.redirect(host + '/', 302);
  const response = await worker.fetch(new Request(host + '/plan/'), env);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('Location'), null);
});
