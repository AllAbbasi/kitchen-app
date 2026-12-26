import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyGet } from '../scripts/release-check.mjs';

const origin = 'https://kitchen.invalid';
const password = 'test-only';

for (const [route, stale, auth] of [['/api/telegram', 404, password]]) {
  test(`post-deploy GET ${route} waits for propagation and preserves authentication`, async t => {
    let elapsed = 0;
    t.mock.method(globalThis, 'fetch', async (target, init) => {
      const request = new Request(target, init);
      assert.equal(request.url, origin + route);
      assert.equal(request.method, 'GET');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers.get('authorization'), auth ? 'Basic ' + btoa('kitchen:test-only') : null);
      return elapsed < 20_000 ? new Response(null, { status: stale }) : Response.json({ ready: true });
    });
    const res = await verifyGet(origin, route, 200, { password: auth, afterDeploy: true, pause: ms => { elapsed += ms; } });
    assert.deepEqual(await res.json(), { ready: true });
  });
}

test('a permanently stale Worker fails after a bounded wait', async t => {
  let elapsed = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  const pause = ms => { elapsed += ms; assert.ok(elapsed <= 30_000); };
  await assert.rejects(verifyGet(origin, '/api/telegram', 200, { password, afterDeploy: true, pause }), /HTTP 404/);
  assert.ok(elapsed >= 20_000);
});

test('preflight, private data exposure and unexpected errors fail on the first response', async t => {
  let status;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }));
  for (const [route, expected, actual, options] of [
    ['/', 200, 401, {}], ['/api/health', 200, 404, { password }],
    ['/api/state', 401, 200, { afterDeploy: true }], ['/api/state', 200, 401, { password, afterDeploy: true }],
    ['/api/telegram', 200, 401, { password, afterDeploy: true }], ['/', 200, 500, { afterDeploy: true }],
  ]) {
    status = actual;
    const pause = () => assert.fail('Unexpected retry');
    await assert.rejects(verifyGet(origin, route, expected, { ...options, pause }), new RegExp('HTTP ' + actual));
  }
});
