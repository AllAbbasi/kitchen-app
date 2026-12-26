import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBot, register } from '../scripts/register-telegram.mjs';
import worker from '../worker/index.mjs';

const origin = 'https://kitchen.invalid';
const url = origin + '/api/telegram/webhook';
const env = {
  KITCHEN_STANDALONE: '1',
  KITCHEN_TELEGRAM_BOT_TOKEN: '123456:' + 'T'.repeat(32),
  KITCHEN_TELEGRAM_BOT_USERNAME: 'KitchenTestBot',
  KITCHEN_TELEGRAM_WEBHOOK_SECRET: 'S'.repeat(35),
};
const updates = ['message', 'callback_query'];
const info = { url, allowed_updates: updates };

function mock(t, options = {}) {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.method, 'POST');
    if (target === url) {
      assert.equal(init.body, '{}');
      assert.equal(init.headers.Authorization, undefined);
      // Exercise the Worker itself. There is deliberately no D1 or chat binding.
      const response = await worker.fetch(new Request(target, init), options.worker ?? env);
      seen.push(response.status);
      return response;
    }
    const method = target.split('/').at(-1);
    assert.equal(target, 'https://api.telegram.org/bot' + env.KITCHEN_TELEGRAM_BOT_TOKEN + '/' + method);
    seen.push(method);
    let result;
    if (method === 'getMe') result = { is_bot: true, username: options.username ?? 'kitchentestbot' };
    else if (method === 'setWebhook') {
      assert.deepEqual(JSON.parse(init.body), {
        url, secret_token: env.KITCHEN_TELEGRAM_WEBHOOK_SECRET, allowed_updates: updates,
      });
      result = true;
    } else if (method === 'getWebhookInfo') result = options.info ?? info;
    else assert.fail('Unexpected Telegram method');
    return Response.json({ ok: true, result });
  });
  return seen;
}

test('release verifies bot identity before migrations without changing Telegram settings', async t => {
  const seen = mock(t);
  await checkBot(env);
  assert.deepEqual(seen, ['getMe']);
});

test('registration exercises both Worker authentication paths and checks Telegram delivery settings', async t => {
  const seen = mock(t);
  await register(origin, env);
  assert.deepEqual(seen, ['getMe', 403, 204, 'setWebhook', 'getWebhookInfo']);
});

test('wrong bot identity stops registration before any webhook calls', async t => {
  const seen = mock(t, { username: 'OtherBot' });
  await assert.rejects(register(origin, env), /different bot/);
  assert.deepEqual(seen, ['getMe']);
});

test('a mismatched Worker secret prevents webhook activation', async t => {
  const seen = mock(t, { worker: { ...env, KITCHEN_TELEGRAM_WEBHOOK_SECRET: 'X'.repeat(35) } });
  await assert.rejects(register(origin, env), /authentication checks/);
  assert.deepEqual(seen, ['getMe', 403, 403]);
});

test('registration fails if Telegram omits buttons or points at another household', async t => {
  for (const incorrect of [{ ...info, allowed_updates: ['message'] }, { ...info, url: 'https://other.invalid/' }]) {
    mock(t, { info: incorrect });
    await assert.rejects(register(origin, env), /did not confirm/);
    t.mock.restoreAll();
  }
});

test('network errors do not echo Telegram credentials into the release log', async t => {
  t.mock.method(globalThis, 'fetch', async target => { throw new Error(target); });
  await assert.rejects(checkBot(env), { message: 'Could not reach Telegram for getMe.' });
});
