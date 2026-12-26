// One bot, many kitchens: each update goes to the kitchen its chat is linked to.
import { askHousehold, chatHeader, householdPattern } from './household.mjs';
import { pairedOwner } from './telegram-inbox.mjs';
import { linkCommand, linkHint, privateChat, telegramChatId, telegramWebhook, webhookRefusal } from './telegram.mjs';

const elsewhere = 'این گفتگو به حساب دیگری متصل است. ابتدا در بخش تلگرامِ همان حساب اتصال را قطع کنید.\nThis chat is linked to another account. Disconnect it there first.';
const empty = () => new Response(null, { status: 204 });
const uuid = (hex) => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

const inUse = async (env, household) =>
  Boolean(await env.DB.prepare('SELECT 1 FROM users WHERE household = ?').bind(household).first());

export async function routeWebhook(request, env, url, readBody, ctx) {
  const refused = await webhookRefusal(request, env);
  if (refused) return refused;
  const update = await readBody();
  const original = () => telegramWebhook(request, env, async () => update, ctx);
  const chat = privateChat(update)?.id;
  if (!chat || !env.HOUSEHOLDS) return original();

  const say = (text) => Response.json({ method: 'sendMessage', chat_id: chat, text }, { headers: { 'Cache-Control': 'no-store' } });
  const text = typeof update.message?.text === 'string' ? update.message.text.trim() : '';
  const code = linkCommand.exec(text);
  const homeChat = telegramChatId(env.KITCHEN_TELEGRAM_CHAT_ID) ?? await pairedOwner(env.DB);
  const route = chat === homeChat ? null
    : await env.DB.prepare('SELECT household FROM telegram_routes WHERE chat_id = ?').bind(chat).first();
  const current = chat === homeChat ? 'home' : route?.household;
  const wanted = code && (code[1] ? uuid(code[1]) : 'home');
  if (wanted && current && wanted !== current) return say(elsewhere);

  const target = current ?? wanted;
  if (!target) return text.startsWith('/start') ? say(linkHint) : empty();
  if (target === 'home') return original();
  if (!householdPattern.test(target) || !await inUse(env, target)) return say(linkHint);

  const response = await askHousehold(env, target, 'webhook', new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': request.headers.get('X-Telegram-Bot-Api-Secret-Token'),
    },
    body: JSON.stringify(update),
  }));
  // The kitchen says which chat it is linked to; only that proves a link code was right.
  const linked = Number(response.headers.get(chatHeader)) === chat;
  if (linked && !route) {
    await env.DB.prepare('INSERT OR REPLACE INTO telegram_routes (chat_id, household) VALUES (?, ?)').bind(chat, target).run();
  } else if (!linked && route && response.ok) {
    await env.DB.prepare('DELETE FROM telegram_routes WHERE chat_id = ?').bind(chat).run();
  }
  const headers = new Headers(response.headers);
  headers.delete(chatHeader);
  return new Response(response.body, { status: response.status, headers });
}

// The cloud browser reading a separate kitchen's receipt photo says which kitchen it came from.
export async function routeReader(request, env) {
  const household = request.headers.get('X-Kitchen-Home') ?? '';
  if (request.method !== 'GET' || !request.headers.has('X-Kitchen-Scan') || !env.HOUSEHOLDS) return null;
  if (!householdPattern.test(household) || !await inUse(env, household)) return null;
  return askHousehold(env, household, 'reader', request);
}
