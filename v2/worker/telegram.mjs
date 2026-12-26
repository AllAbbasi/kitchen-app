import { normalizeFa } from '../../lib/categorize.mjs';
import { knownListName, readSpeech } from '../receipts/list-text.mjs';
import { readKitchen } from './kitchen.mjs';
import { canPair, inbox, pairedOwner, queuePhoto, useLink } from "./telegram-inbox.mjs";
import { finishIntent, finishReply, undoReply } from './telegram-finish.mjs';
import { createDraft, draftReply, openDraft } from './telegram-draft.mjs';
import { recipeDetail, recipeIndex } from './catalogue.mjs';
import { mealReply } from './telegram-meals.mjs';
import { menuAction, menuCommands, menuKeyboard, menuText, moreKeyboard } from './telegram-menu.mjs';
import { kitchenPage } from './telegram-views.mjs';
import { looksLikeJson } from '../receipts/json-list.mjs';
import { button, buttons, canReadPhotos, enqueueVoice, findPending, isJsonFile, jsonDraft, listDraft, namesDraft, scheduleScan, sendPrivate, telegramCall } from './telegram-media.mjs';
import { secretsMatch } from './private-access.mjs';

export const telegramSecretPattern = /^[A-Za-z0-9_-]{32,128}$/u;

export function telegramChatId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/u.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id < 2 ** 52 ? id : null;
}

function boundedMessage(text) {
  if (text.length <= 3900) return text;
  return text.slice(0, 3888).replace(/[\uD800-\uDBFF]$/u, '') + '\n…';
}

const empty = () => new Response(null, { status: 204 });
// Words that make a typed sentence a doubt or a plan rather than a request.
const unsure = /(?:^|\s)(?:almost|nearly|maybe|probably|think|might|if|running|شاید|تقریبا|احتمالا|اگه|اگر|نزدیکه|داره)(?=\s|$)/iu;

// Small talk is not a product.
const smallTalk = /^(?:hi|hey|hello|thanks|thank you|ok|okay|yes|no|test)\b|^(?:سلام|درود|مرسی|ممنون|متشکرم|باشه|اوکی|خوبی|چطوری|بله|آره|نه)(?=\s|$)/iu;

// A name the kitchen already uses counts as a product, besides the catalogue.
async function familiar(db, names) {
  if (names.some(knownListName)) return true;
  return (await unfamiliar(db, names)).length < names.length;
}
const allFamiliar = async (db, names) => !(await unfamiliar(db, names)).length;

async function unfamiliar(db, names) {
  const { state } = await readKitchen(db);
  const stored = new Set([...state.inventory, ...state.depleted, ...state.shopping]
    .map(row => normalizeFa(row.name ?? row.text)));
  return names.filter(name => !knownListName(name) && !stored.has(normalizeFa(name)));
}
const reply = value => Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
const configured = env => env.KITCHEN_STANDALONE === '1' &&
  telegramSecretPattern.test(env.KITCHEN_TELEGRAM_WEBHOOK_SECRET ?? '');

export async function telegramApi(request, env, url, readBody) {
  if (!configured(env)) return new Response(null, { status: 404 });
  return inbox(request, env, url, readBody, telegramChatId(env.KITCHEN_TELEGRAM_CHAT_ID));
}

// The answer for a request that is not Telegram's own, or null when it is.
export async function webhookRefusal(request, env) {
  const secret = env.KITCHEN_TELEGRAM_WEBHOOK_SECRET;
  const pinned = telegramChatId(env.KITCHEN_TELEGRAM_CHAT_ID);
  if (!configured(env) || (!pinned && !canPair(env))) return new Response(null, { status: 404 });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const supplied = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!telegramSecretPattern.test(supplied) || !await secretsMatch(supplied, secret)) {
    return new Response(null, { status: 403 });
  }
  return null;
}

// The person's own chat with the bot. Groups, channels and other bots are ignored.
export function privateChat(update) {
  const { message, callback_query: callback } = update;
  if (message && callback) return null;
  const chat = (message ?? callback?.message)?.chat;
  const user = (message ?? callback)?.from;
  if (chat?.type !== 'private' || user?.is_bot || user?.id !== chat.id || !telegramChatId(String(chat.id))) return null;
  return chat;
}

export const linkCommand = /^\/start (?:([a-f0-9]{32}))?([a-f0-9]{32})$/;
export const linkHint = 'برای اتصال، در سایت آشپزخانه بخش تلگرام را باز کنید.\nOpen Telegram in your Kitchen to link this chat.';

export async function telegramWebhook(request, env, readBody, ctx) {
  const refused = await webhookRefusal(request, env);
  if (refused) return refused;
  const pinned = telegramChatId(env.KITCHEN_TELEGRAM_CHAT_ID);

  const update = await readBody();
  const message = update.message;
  const callback = update.callback_query;
  const chat = privateChat(update);
  if (!chat) return empty();
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  const data = typeof callback?.data === 'string' ? callback.data : '';
  const db = env.DB;
  const owner = pinned ?? await pairedOwner(db);
  const say = (text, markup, edit = false, replyTo, entities) => reply({
    method: edit ? 'editMessageText' : 'sendMessage', chat_id: chat.id,
    ...(edit ? { message_id: callback.message.message_id } : {}),
    ...(replyTo ? { reply_parameters:{message_id:replyTo,allow_sending_without_reply:true} } : {}),
    text: boundedMessage(text), ...(entities ? {entities} : {}), link_preview_options: { is_disabled: true }, reply_markup: markup,
  });
  if (!owner) {
    // A separate kitchen's link names it in front of the code.
    const code = linkCommand.exec(text);
    if (code && code[1] === env.KITCHEN_HOUSEHOLD?.replaceAll('-', '') && await useLink(db, code[2], chat.id)) {
      return say('آشپزخانه متصل شد. Kitchen linked.\n\n' + menuText('menu', true), menuKeyboard(true));
    }
    if (text.startsWith('/start')) return say(linkHint);
    return empty();
  }
  if (owner !== chat.id) return empty();
  const answer = text => {
    if (callback?.id && ctx?.waitUntil) ctx.waitUntil(telegramCall(env, 'answerCallbackQuery',
      { callback_query_id: callback.id, ...(text ? { text } : {}) }));
  };
  // Card and pack buttons answer after the tap is checked, to report a stale one.
  if (!/^(?:finish|draft):/.test(data)) answer();
  const choose = /^nav:(en|fa)$/.exec(data)?.[1] ??
    (/^(?:🌐\s*)?English$/i.test(text) ? 'en' : /^(?:🌐\s*)?فارسی$/.test(text) ? 'fa' : null);
  if (choose) await db.prepare(`INSERT INTO telegram_settings(owner_id,language) VALUES(?,?)
    ON CONFLICT(owner_id) DO UPDATE SET language=excluded.language`).bind(owner, choose).run();
  const fa = (choose ?? (await db.prepare('SELECT language FROM telegram_settings WHERE owner_id=?').bind(owner).first())?.language) !== 'en';
  const tr = (persian, english) => fa ? persian : english;
  const home = menuKeyboard(fa);
  // Asking for a reply would take the menu keyboard away, so the bot remembers what it asked.
  // The next message answers it; any other tap or command drops it.
  const ask = action => db.prepare(`INSERT INTO telegram_waiting(owner_id,action,expires_at) VALUES(?,?,unixepoch()+600)
    ON CONFLICT(owner_id) DO UPDATE SET action=excluded.action, expires_at=excluded.expires_at`).bind(owner, action).run();
  const content = message && ['text', 'voice', 'audio', 'photo', 'document'].some(kind => message[kind]);
  const waiting = content && !menuAction(text) && !text.startsWith('/')
    ? (await db.prepare('SELECT action FROM telegram_waiting WHERE owner_id=? AND expires_at>unixepoch()').bind(owner).first())?.action
    : undefined;
  // The photos of one album arrive separately, and all of them answer the same question.
  if (content || callback) await db.prepare(waiting && message.media_group_id
    ? 'UPDATE telegram_waiting SET expires_at=unixepoch()+20 WHERE owner_id=?'
    : 'DELETE FROM telegram_waiting WHERE owner_id=?').bind(owner).run();
  const respond = (fields, edit = false) => say(fields.text, fields.reply_markup ?? (edit ? buttons([]) : home), edit, undefined, fields.entities);
  const menu = () => {
    // The same actions are also in Telegram's own menu beside the message field.
    if (ctx?.waitUntil && canPair(env)) {
      ctx.waitUntil(telegramCall(env, 'setMyCommands', { commands: menuCommands(fa), scope: { type: 'chat', chat_id: owner } }));
      ctx.waitUntil(telegramCall(env, 'setChatMenuButton', { chat_id: owner, menu_button: { type: 'commands' } }));
    }
    return say(menuText('menu', fa), home);
  };
  const undoButtons = revision => buttons([[button(tr('↩️ بازگرداندن', '↩️ Undo'), 'undo:' + revision)]]);
  const expired = () => say(tr('این پیش‌نویس دیگر موجود نیست.', 'This draft is no longer available.'), home);
  const origin = env.KITCHEN_ORIGIN || new URL(request.url).origin;
  if (choose) return menu();
  if (data.startsWith('finish:')) {
    const result = await finishReply(db, message, callback, fa);
    if (!result.settled) return reply(result);
    answer();
    return say(result.text, result.undoRevision == null ? buttons([]) : undoButtons(result.undoRevision), true);
  }
  // A correction the bot asked for counts as the reply to that question.
  const question = /^draft:([a-f0-9]{16})$/.exec(waiting ?? '')?.[1];
  if (question && message.text && !message.reply_to_message &&
      await db.prepare('SELECT 1 FROM telegram_drafts WHERE prompt=? AND prompt_until>unixepoch()').bind(question).first()) {
    message.reply_to_message = { from: { is_bot: true }, text: '\n🧾 #' + question };
  }
  const source = message?.reply_to_message;
  if (data.startsWith('draft:') || source?.from?.is_bot) {
    const preview = await draftReply(db, owner, message, callback, fa);
    if (preview) {
      // A second tap must not overwrite the result, and its undo button, with an error.
      if (callback && preview.stale) return reply({ method: 'answerCallbackQuery', callback_query_id: callback.id, text: preview.text });
      answer();
      if (preview.ask) await ask(preview.ask);
      // A link that writes the list into the message box, ready to edit. Telegram refuses very long links.
      const prefill = preview.prefill && env.KITCHEN_TELEGRAM_BOT_USERNAME &&
        'https://t.me/' + env.KITCHEN_TELEGRAM_BOT_USERNAME + '?text=' + encodeURIComponent(preview.prefill);
      if (prefill && prefill.length <= 2000) preview.reply_markup =
        buttons([[{ text: tr('✏️ ویرایش در کادر پیام', '✏️ Edit in the message box'), url: prefill }]]);
      if (preview.followUp && ctx?.waitUntil) ctx.waitUntil(sendPrivate(env, owner, {
        text: preview.followUp.text, reply_markup: preview.followUp.reply_markup,
      }));
      const done = callback && /:(?:cancel|save|pantry|shopping|finish)$/.test(data) &&
        !preview.reply_markup?.inline_keyboard.flat().some(b => b.callback_data?.endsWith(':cancel'));
      return respond(preview, done);
    }
  }

  // The last text of each list is its earlier wording: people may still reply to those messages.
  const prompts = {
    price: ['🏷 قیمت کدام کالا را می‌خواهید؟', '🏷 Which item should I look up?', '🏷 قیمت کدام کالا را می‌خواهی؟'],
    search: ['🔎 دنبال چه چیزی در خانه می‌گردید؟', '🔎 What should I find in your pantry?', '🔎 دنبال چه چیزی در خانه می‌گردی؟'],
    add: [menuText('add', true), menuText('add', false), '➕ چی اضافه کنم؟\nمتن، ویس، عکس (فیش هم می‌شه) یا JSON.'],
    finish: [menuText('finish', true), menuText('finish', false), '✅ چی تموم شد؟\nمتن، ویس، عکس یا JSON.'],
  };
  // Match only explicit replies to one of our prompts. No hidden conversation mode.
  const shortcut = menuAction(text);
  let prompt = !shortcut && source?.from?.is_bot
    ? Object.keys(prompts).find(k => prompts[k].includes(source.text?.trim())) : undefined;
  if (!source && Object.hasOwn(prompts, waiting ?? '')) prompt = waiting;
  const caption = typeof message?.caption === 'string' ? message.caption : '';
  const asked = prompt === 'finish' || readSpeech(caption).intent === 'finish' ? 'finish' : prompt === 'add' ? 'add' : 'auto';
  // Someone who chose «تمام شد» and typed exact names has nothing left to confirm.
  const settle = async fields => {
    const finish = fields.reply_markup?.inline_keyboard?.flat().find(b => /^draft:\w+:finish$/.test(b.callback_data ?? ''));
    if (!finish) return respond(fields);
    const result = await draftReply(db, owner, null, { data: finish.callback_data, from: { id: owner }, message }, fa);
    if (result.followUp && ctx?.waitUntil) ctx.waitUntil(sendPrivate(env, owner, result.followUp));
    return respond(result);
  };
  if (isJsonFile(message?.document) || looksLikeJson(text)) {
    const fields = await jsonDraft(env, owner, message, fa, asked);
    return fields ? asked === 'finish' ? settle(fields) : respond(fields) : expired();
  }

  const photo = Array.isArray(message?.photo) ? message.photo.at(-1) : undefined;
  const attachment = message?.document;
  const audio = message?.voice ?? message?.audio ?? (attachment?.mime_type?.startsWith('audio/') ? attachment : null);
  if (photo || (attachment && !audio)) {
    if (!canPair(env)) return empty();
    const image = photo || (attachment.mime_type === 'image/jpeg' ? attachment : null);
    const { result, id } = await queuePhoto(db, owner, image, asked === 'finish' ? 'finish/' + owner + '/' + message.message_id : undefined);
    if (result === 'invalid') return say(tr('عکس (تا ۱۵ مگابایت)، پیام صوتی، متن یا JSON بفرستید.', 'Send a photo under 15 MB, a voice note, text or JSON.'), home);
    if (result === 'saved') return say(tr('این فیش قبلاً ثبت شده است.', 'Already recorded.'), home);
    if (result === 'full') return say(tr('ابتدا فیش‌های قبلی را بررسی کنید و سپس دوباره بفرستید.', 'Review your pending receipts first, then resend.'),
      buttons([[button(tr('پیش‌نویس‌ها', 'Drafts'), 'nav:receipt')]]));
    if (result === 'queued') await scheduleScan(env, ctx, origin, owner, id, fa, asked);
    const review = buttons([[button(tr('بررسی فیش', 'Review receipt'), 'review:' + id.slice(0, 32))]]);
    if (result === 'pending') return say(tr('این فیش در انتظار بررسی است.', 'Already waiting for review.'), review);
    // The items arrive by themselves, so there is nothing to tap yet.
    if (canReadPhotos(env, ctx)) return say(tr('📷 دریافت شد. در حال خواندن…', '📷 Got it. Reading…'), home);
    return say(tr('عکس دریافت شد. برای وارد کردن اقلام، دکمه را بزنید.', 'Photo ready for review. Tap Review receipt to enter the items.'), review);
  }
  const review = /^(review|rescan):([a-f0-9]{32})$/.exec(data);
  if (review) {
    const row = await findPending(db, owner, review[2]);
    if (!row) return expired();
    const draft = await openDraft(db, owner, row.id, fa);
    if (draft && (review[1] === 'review' || !draft.reply_markup.inline_keyboard.flat().some(b => b.callback_data?.startsWith('rescan:')))) return respond(draft);
    if (row.file_id === 'pantry:list') {
      const processing = await db.prepare('SELECT 1 FROM telegram_scans WHERE id=? AND audio_file_id IS NOT NULL').bind(row.id).first();
      return processing ? say(tr('🎙 در حال شنیدن…',
        '🎙 Listening…'), home) : expired();
    }
    if (!env.BROWSER || !ctx?.waitUntil) {
      const manual = draft ?? await createDraft(db, owner, row.id, '', fa);
      return manual ? respond(manual) : expired();
    }
    await scheduleScan(env, ctx, origin, owner, row.id, fa);
    return say(tr('🧾 در حال خواندن…', '🧾 Reading…'), home);
  }

  const nav = /^nav:([a-z]+)(?::(\d{1,4})(?::([^\r\n]+))?)?$/.exec(data);
  const page = Number(nav?.[2] ?? 0);
  const slash = /^\/([a-z]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]+))?$/iu.exec(text);
  let action = nav?.[1] ?? shortcut?.action ?? slash?.[1].toLowerCase();
  let query = nav?.[3] ?? shortcut?.query ?? slash?.[2]?.trim() ?? '';
  if (prompt && text) {
    action = undefined;
    if (prompt === 'price' || prompt === 'search') {
      action = prompt === 'search' ? 'stock' : 'price';
      query = text;
    }
  }

  // Typed commands with arguments do what they say.
  let typed = text;
  if (slash && query) {
    if (action === 'search') action = 'stock';
    else if (action === 'add' || action === 'list') {
      typed = query;
      prompt = 'add';
      action = undefined;
    } else if (action === 'finish') action = undefined;
  }

  if (message?.video_note) {
    return say(tr('پیام صوتی بفرستید یا متن آن را وارد کنید.', 'Send a voice note or paste the transcript from Telegram.'), home);
  }
  if (action === 'list') action = 'add';
  // Every voice note becomes a card and waits for a tap.
  const purpose = typed.startsWith('+') ? 'buy' : typed.startsWith('/finish') ? 'finish' : prompt === 'add' ? 'add' : asked;
  if (audio) {
    const replyTo = message.message_id;
    const input = { ...message, voice: audio, text: '' };
    const answerVoice = (value, markup = home) => say(value, markup, false, replyTo);
    if (audio.duration > 45) return answerVoice(tr('پیام صوتی باید کمتر از ۴۵ ثانیه باشد.',
      'Send a voice note of 45 seconds or less, or paste the Telegram transcript.'));
    if (ctx?.waitUntil && env.AI) {
      const result = await enqueueVoice(env, ctx, owner, input, fa, purpose);
      if (result === 'invalid') return answerVoice(tr('پیام یا فایل صوتی تا ۴ مگابایت بفرستید.',
        'Send a short voice note or audio file up to 4 MB.'));
      if (result === 'full') return answerVoice(tr('ابتدا چند پیش‌نویس قبلی را بررسی کنید.', 'Review some pending drafts first.'),
        buttons([[button(tr('پیش‌نویس‌ها', 'Drafts'), 'nav:receipt')]]));
      if (result === 'saved') return answerVoice(tr('این مورد قبلاً ثبت شده است.', 'This list was already saved.'));
      return answerVoice(tr('🎙 در حال شنیدن…', '🎙 Listening…'));
    }
    const fields = await listDraft(env, owner, input, fa, purpose);
    return fields ? answerVoice(fields.text, fields.reply_markup ?? home) : expired();
  }

  // Without a clear «تمام شد» or «+», a typed product only gets a card.
  if (!action && !callback && typed && typed.length <= 8000) {
    const said = readSpeech(typed.replace(/^\/finish(?:@\w+)?\s*/iu, ''));
    const names = said.items.map(item => item.name);
    const add = typed.startsWith('+');
    const finished = finishIntent(typed);
    const question = /[?؟]/u.test(typed);
    if (!question && (add || finished || prompt === 'finish' || typed.startsWith('/finish')) &&
        (names.length < 2 || finished && await familiar(db, [finished]))) {
      const result = await finishReply(db, { ...message, text: typed }, null, fa);
      if (result?.undoRevision != null) return say(result.text, undoButtons(result.undoRevision));
      if (result) return respond(result);
    }
    const short = names.every(name => name.split(/\s+/u).length <= 5);
    if (names.length && !question && (prompt || add || typed.startsWith('/finish') ||
        short && !unsure.test(typed) && (said.intent || await familiar(db, names) ||
          // An unknown product, such as a new grocery, still gets its card.
          names.length === 1 && names[0].split(/\s+/u).length < 3 && !smallTalk.test(typed)))) {
      const replyTo = message.message_id;
      const fields = await listDraft(env, owner, { message_id: replyTo, text: typed.replace(/^\+\s*/u, '') }, fa,
        purpose);
      if (fields && prompt === 'finish' && await allFamiliar(db, names)) return settle(fields);
      return fields ? say(fields.text, fields.reply_markup ?? home, false, replyTo) : expired();
    }
  }
  if (action === 'menu' || action === 'start' || action === 'help') return menu();
  if (action === 'meals' || data.startsWith('meal:')) {
    const catalogue = { index: () => recipeIndex(env, origin), detail: id => recipeDetail(env, origin, id) };
    const result = await mealReply(db, fa, catalogue, data);
    if (!result.buy) return respond(result, !!callback);
    // One card per dish and message, so a second tap does not add the list twice.
    const card = await namesDraft(env, owner, callback.message.message_id + '/' + data, result.buy, fa);
    return respond(card);
  }
  if (action === 'more') return say(menuText('more', fa), moreKeyboard(fa), !!nav);
  // What was opened from inside «بیشتر» keeps a way back to it.
  const back = nav && ['spending', 'price', 'low', 'finished', 'recent', 'receipt'].includes(action)
    ? [button(tr('‹ بازگشت', '‹ Back'), 'nav:more')] : [];
  if (data === 'nav:home') return say(menuText('menu', fa), buttons([]), true);
  if (data === 'nav:keep') return say(tr('چیزی بازگردانده نشد.', 'OK, nothing was undone.'), buttons([]), true);
  // Inline buttons carry the revision they belong to. An older menu can request
  // a fresh confirmation without treating its own message ID as a user action.
  const undo = /^undo:(\d{1,15})$/.exec(data);
  if (undo) return respond(await undoReply(db, owner, fa, null, Number(undo[1])), true);
  if (action === 'undo') return respond(await undoReply(db, owner, fa, message?.message_id ?? null, nav ? 'confirm' : null), !!nav);
  if (action === 'receipt') {
    const drafts = await db.prepare(`SELECT id, file_id, created_at FROM telegram_receipts
      WHERE chat_id=? AND expires_at>unixepoch() AND NOT EXISTS (
        SELECT 1 FROM purchase_imports WHERE import_key='receipt:telegram:'||telegram_receipts.id
      ) ORDER BY created_at DESC LIMIT 11 OFFSET ?`).bind(owner, page * 10).all();
    const rows = drafts.results.slice(0, 10).map(row => {
      const date = new Date(row.created_at).toLocaleString(fa ? 'fa-IR' : 'en-GB', { timeZone: 'Europe/Zurich', dateStyle: 'short', timeStyle: 'short' });
      return [button((row.file_id === 'pantry:list' ? '🎙 ' : '🧾 ') + date, 'review:' + row.id.slice(0, 32))];
    });
    const pages = navigation(action, page, drafts.results.length > 10, fa);
    if (pages.length) rows.push(pages);
    if (back.length) rows.push(back);
    return say(menuText(action, fa), rows.length || nav ? buttons(rows) : home, !!nav);
  }
  if (Object.hasOwn(prompts, action) && !query) {
    await ask(action);
    return say(tr(...prompts[action]), home);
  }
  if (action) {
    const view = await kitchenPage(db, action, query, fa, page);
    if (view) {
      const canPage = new TextEncoder().encode(query).length <= 46 && !/[\n\r]/.test(query);
      const row = navigation(action, page, view.hasNext && canPage, fa, query);
      if (view.hasNext && !canPage) view.text += tr('\nجست‌وجوی دقیق‌تری انجام دهید.', '\nNarrow your search to see the remaining matches.');
      if (action === 'stock') row.unshift(button(tr('🔎 جست‌وجو', '🔎 Search'), 'nav:search'));
      const rows = [row, back].filter(line => line.length);
      return say(view.text, rows.length ? buttons(rows) : nav ? buttons([]) : home, !!nav);
    }
  }
  return text || callback ? menu() : empty();
}

function navigation(action, page, hasNext, fa, query = '') {
  const target = index => 'nav:' + action + ':' + index + (query ? ':' + query : '');
  const row = [];
  if (page) row.push(button(fa ? 'قبلی' : 'Previous', target(page - 1)));
  if (hasNext) row.push(button(fa ? 'بعدی' : 'Next', target(page + 1)));
  return row;
}
