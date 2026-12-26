import { telegramSecretPattern } from '../worker/telegram.mjs';
import { canPair } from '../worker/telegram-inbox.mjs';

const updates = ['message', 'callback_query'];

async function call(token, method, body = {}) {
  let response, result;
  try {
    response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(12_000), redirect: 'error',
    });
    result = await response.json();
  } catch {
    // Neither the Bot API request URL nor its error body belongs in the release log.
    throw new Error('Could not reach Telegram for ' + method + '.');
  }
  if (!response.ok || !result?.ok) throw new Error(`Telegram ${method} failed (HTTP ${response.status}).`);
  return result.result;
}

export async function checkBot(env) {
  if (!canPair(env) || !telegramSecretPattern.test(env.KITCHEN_TELEGRAM_WEBHOOK_SECRET ?? '')) {
    throw new Error('Check the Telegram bot username, token and webhook secret.');
  }
  const bot = await call(env.KITCHEN_TELEGRAM_BOT_TOKEN, 'getMe');
  if (!bot?.is_bot || bot.username?.toLowerCase() !== env.KITCHEN_TELEGRAM_BOT_USERNAME.toLowerCase()) {
    throw new Error('The Telegram token belongs to a different bot. Check the configured username.');
  }
}

export async function register(origin, env) {
  let publicUrl;
  try {
    publicUrl = new URL(origin);
  } catch {
    throw new Error('Supply the standalone Worker HTTPS URL.');
  }
  if (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password ||
      publicUrl.port || publicUrl.search || publicUrl.hash || publicUrl.pathname !== '/') {
    throw new Error('Supply the standalone Worker HTTPS origin.');
  }
  await checkBot(env);
  const token = env.KITCHEN_TELEGRAM_BOT_TOKEN;
  const secret = env.KITCHEN_TELEGRAM_WEBHOOK_SECRET;
  const url = new URL('/api/telegram/webhook', publicUrl).href;
  // An empty update exercises the Worker without contacting a chat or changing stock.
  for (const signed of [false, true]) {
    const headers = { 'Content-Type': 'application/json' };
    if (signed) headers['X-Telegram-Bot-Api-Secret-Token'] = secret;
    const response = await fetch(url, {
      method: 'POST', headers, body: '{}', redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
    if (response.status !== (signed ? 204 : 403)) {
      throw new Error('The Worker failed Telegram webhook authentication checks.');
    }
  }
  const ok = await call(token, 'setWebhook', { url, secret_token: secret, allowed_updates: updates });
  if (ok !== true) throw new Error('Telegram did not register the webhook.');
  const info = await call(token, 'getWebhookInfo');
  if (info?.url !== url || !Array.isArray(info.allowed_updates) ||
      !updates.every(type => info.allowed_updates.includes(type))) {
    throw new Error('Telegram did not confirm the expected webhook, messages and confirmation buttons.');
  }
}

if (import.meta.main) {
  try {
    if (process.argv[2] === '--check-bot') {
      await checkBot(process.env);
      console.log('Verified Telegram bot identity.');
    } else {
      await register(process.argv[2], process.env);
      console.log('Verified Telegram webhook for messages and confirmation buttons.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
