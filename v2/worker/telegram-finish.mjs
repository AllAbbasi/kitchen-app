import { currentSection, normalizeFa } from '../../lib/categorize.mjs';
import { exactProductName, identifyProduct, productDetails, productKey, productPurchasedOn } from '../catalogue/items.mjs';
import { englishNames } from '../catalogue/names.mjs';
import { applyTelegramAction, readKitchen } from './kitchen.mjs';

const command = /^\/finish(?:@\w+)?(?:\s+(.+))?$/iu;
const phrases = [
  /^(?:(?:we(?:'re| are)|i(?:'m| am)) )?(?:all )?out of (.+)$/iu,
  /^(?:(?:we|i)(?:'ve| have)? )?(?:ran|run) out of (.+)$/iu,
  /^(?:(?:we|i)(?:'ve| have)? )?(?:just )?(?:finished|used up) (.+)$/iu,
  /^no more (.+)$/iu,
  /^(.+?)(?: is| are|'s)? (?:all )?(?:finished|gone|used up)$/iu,
  /^(.+?) (?:is|are|ran|(?:has|have) run) out$/iu,
  /^(.+?) (?:تموم|تمام)[\s‌]*(?:ه|شد(?:ه(?: است)?)?|کرد(?:م|یم))?$/u,
  /^(?:دیگه |دیگر )?(.+?) (?:دیگه |دیگر )?(?:ندارم|نداریم|نمونده|نمانده)$/u,
];
const now = () => Math.floor(Date.now() / 1000);
const promptLifetime = 5 * 60;
const maxChoices = 12;
const callbackPattern = /^finish:(en|fa):([0-9a-f]{32}):(all|add|0|[1-9]\d{0,15})$/u;

export function finishIntent(text) {
  if (typeof text !== 'string' || text.length > 512 || /[\r\n؟?]/u.test(text)) return '';
  const value = text.trim().replace(/[!.。]+$/u, '').trim().replace(/\s+/gu, ' ')
    .replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\u064b-\u065f\u0670]/gu, '').replace(/’/gu, "'");
  const direct = command.exec(value);
  if (value.startsWith('/') && !direct) return '';
  const match = direct || phrases.map(pattern => pattern.exec(value)).find(Boolean);
  let name = (match?.[1] || '').trim().replace(/^the /iu, '').replace(/ (?:را|رو)$/u, '');
  if (!/[\p{L}\p{N}]/u.test(name) || name.length > 200 || /[,،;؛/]| (?:and|or|و|یا) /iu.test(name)) return '';
  if (/\b(?:not|no|never|\w+n't|almost|nearly|maybe|probably|think|might|if|still|running|just about|is|are)\b/iu.test(name) ||
      /(?:^| )(?:نه|هنوز|شاید|تقریبا|احتمالا|فکر|داره|اگر|اگه|نزدیکه)(?: |$)/u.test(name)) return '';
  const base = name.replace(/[‌ ]?(?:مون|مان|م)$/u, '');
  if (!exactProductName(name) && exactProductName(base)) name = base;
  return name;
}

function compact(value, limit) {
  const text = String(value).replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').replace(/\s+/gu, ' ').trim();
  return text.length > limit ? text.slice(0, limit - 1).replace(/[\ud800-\udbff]$/u, '') + '…' : text;
}

function productName(item, fa) {
  const { name } = identifyProduct(item.name);
  return fa ? name : englishNames.get(name) ?? item.name;
}

const reply = (owner, text) => ({ method: 'sendMessage', chat_id: owner, text });
const fields = ['inventory', 'shopping', 'depleted'];
const inFamily = (row, key) => productKey(row.name ?? row.text) === key;

// Save only the affected families, including original positions, not an entire kitchen.
// Leave ID counters monotonic when undoing an insertion.
export function capture(state, keys) {
  const rows = {};
  for (const field of fields) {
    rows[field] = state[field].flatMap((row, index) => keys.some(key => inFamily(row, key)) ? [[index, row]] : []);
  }
  return JSON.stringify({ keys, rows });
}

const savedKeys = ({ key, keys }) => keys ?? [key];

function restore(state, json) {
  const saved = JSON.parse(json);
  const { rows } = saved;
  for (const field of fields) {
    state[field] = state[field].filter(row => !savedKeys(saved).some(key => inFamily(row, key)));
    for (const [index, row] of rows[field]) {
      // The saved rows may predate the current shelves.
      if (row.section) row.section = currentSection(row.section, row.name);
      if (row.group) row.group = currentSection(row.group, row.text);
      state[field].splice(index, 0, row);
    }
  }
}

// Keep a high-water mark for the owner's message IDs even after a button is consumed.
function claimMessage(db, owner, messageId, revision, token, choices = null) {
  return db.prepare(`INSERT INTO telegram_finish_intents
    (owner_id, token, message_id, revision, choices_json, expires_at)
    SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT revision FROM kitchen_state WHERE id = 1) IS ?
    ON CONFLICT(owner_id) DO UPDATE SET token = excluded.token, message_id = excluded.message_id,
      revision = excluded.revision, choices_json = excluded.choices_json, expires_at = excluded.expires_at
      WHERE excluded.message_id > telegram_finish_intents.message_id`)
    .bind(owner, token, messageId, revision ?? -1, JSON.stringify(choices ?? []), choices ? now() + promptLifetime : 0, revision);
}

async function commit(db, { state, revision }, owner, { messageId, token }, ids, name) {
  const undo = capture(state, [productKey(name)]);
  applyTelegramAction(state, ids, name);

  // D1 batches roll back together. Only this attempt can pass the two write guards,
  // even when a callback, cancellation, duplicate update or app edit races it.
  const attempt = crypto.randomUUID();
  const claim = token
    ? db.prepare(`UPDATE telegram_finish_intents SET token = ?, choices_json = '[]', expires_at = 0
      WHERE owner_id = ? AND token = ? AND expires_at > ? AND revision = ?
      AND (SELECT revision FROM kitchen_state WHERE id = 1) = ?`).bind(attempt, owner, token, now(), revision, revision)
    : claimMessage(db, owner, messageId, revision, attempt);
  const guard = 'EXISTS (SELECT 1 FROM telegram_finish_intents WHERE owner_id = ? AND token = ?)';
  const [result] = await db.batch([
    claim,
    db.prepare(`INSERT INTO telegram_actions (owner_id, revision, undo_json, expires_at)
      SELECT ?, ?, ?, ? WHERE ${guard}
      ON CONFLICT(owner_id) DO UPDATE SET revision = excluded.revision,
        undo_json = excluded.undo_json, expires_at = excluded.expires_at`)
      .bind(owner, (revision ?? -1) + 1, undo, now() + promptLifetime, owner, attempt),
    db.prepare(`INSERT INTO kitchen_state (id, revision, payload)
      SELECT 1, 0, ? WHERE ${guard}
      ON CONFLICT(id) DO UPDATE SET revision = revision + 1, payload = excluded.payload`)
      .bind(JSON.stringify(state), owner, attempt),
  ]);
  return result.meta.changes === 1;
}

export async function undoReply(db, owner, fa = false, messageId = null, target = null) {
  const unavailable = reply(owner, fa ? 'در ۵ دقیقهٔ اخیر تغییری برای بازگرداندن نیست.' : 'No change to undo in the last 5 minutes.');
  const action = await db.prepare('SELECT revision, undo_json FROM telegram_actions WHERE owner_id = ? AND expires_at > ?')
    .bind(owner, now()).first();
  if (!action) return unavailable;
  const { state, revision } = await readKitchen(db);
  const changed = reply(owner, fa ? 'پس از آن تغییر دیگری ثبت شده است. چیزی بازگردانده نشد.' : 'A later change was saved. Nothing was undone.');
  if (action.revision !== revision || (typeof target === 'number' && target !== revision)) return changed;
  if (target === 'confirm') {
    const name = compact(savedKeys(JSON.parse(action.undo_json))
      .map(key => productName({ name: key }, fa)).join(fa ? '، ' : ', '), 200);
    return { ...reply(owner, fa ? 'آخرین تغییر «' + name + '» بازگردانده شود؟' : 'Undo the last change to ' + name + '?'),
      reply_markup: { inline_keyboard: [[
        {text:fa?'↩️ بازگرداندن':'↩️ Undo',callback_data:'undo:' + revision},
        {text:fa?'لغو':'Cancel',callback_data:'nav:keep'},
      ]] } };
  }
  restore(state, action.undo_json);
  const [result] = await db.batch([
    db.prepare(`UPDATE kitchen_state SET payload = ?, revision = revision + 1 WHERE id = 1 AND revision = ?
      AND EXISTS (SELECT 1 FROM telegram_actions WHERE owner_id = ? AND revision = ? AND expires_at > ?)
      AND NOT EXISTS (SELECT 1 FROM telegram_finish_intents WHERE owner_id = ? AND message_id >= ?)`)
      .bind(JSON.stringify(state), revision, owner, revision, now(), owner, messageId),
    db.prepare('DELETE FROM telegram_actions WHERE owner_id = ? AND revision = ? AND (SELECT revision FROM kitchen_state WHERE id = 1) > ?')
      .bind(owner, revision, revision),
    db.prepare(`UPDATE telegram_finish_intents SET token = '', choices_json = '[]', expires_at = 0, message_id = ?
      WHERE owner_id = ? AND message_id < ? AND revision < ?`).bind(messageId, owner, messageId, revision),
  ]);
  if (!result.meta.changes) return changed;
  return reply(owner, fa ? '↩️ بازگردانده شد.' : 'Undid the last change.');
}

function matchesProduct(item, name, key) {
  if (!inFamily(item, key)) return false;
  // A longer phrase such as “milk chocolate” must not silently become “milk”.
  const phrase = normalizeFa(name);
  if (exactProductName(name) || phrase === key) return true;
  const details = item.props.جزئیات || '';
  return [item.name, details, item.name + ' ' + details].some(value => normalizeFa(value) === phrase);
}

function done(fa, name, finished, last) {
  const label = compact(productName({ name }, fa), 65);
  if (!finished) return fa ? `🛒 به لیست خرید اضافه شد: ${label}` : `🛒 Added to your shopping list: ${label}`;
  if (!last) return fa ? `✅ یک بستهٔ ${label} تمام شد و هنوز موجود است.` : `✅ One pack of ${label} finished. You still have more.`;
  return fa ? `✅ ${label} تمام شد و به لیست خرید اضافه شد.` : `✅ ${label} finished. It’s on your shopping list.`;
}

function packMessage(owner, fa, token, choices, last, name) {
  const ids = choices.map(item => item.id);
  const label = compact(productName({ name }, fa), 65);
  const visible = choices.slice(0, maxChoices);
  const text = !ids.length
    ? (fa ? `${label} قبلاً تمام شده است. به لیست خرید اضافه شود؟` : `${label} is already finished. Add it to your shopping list?`)
    : ids.length > 1
      ? (fa ? `کدام بستهٔ ${label} تمام شد؟` : `Which pack of ${label} did you finish?`)
      : last
        ? (fa ? 'این آخرین بسته است. تمام شد و به لیست خرید اضافه شود؟'
          : 'This is the last pack. Finish it and add it to your shopping list?')
        : (fa ? 'این بسته تمام شد؟ بسته‌های دیگر موجود می‌مانند.' : 'Finish this pack? Other packs will remain.');
  const rows = visible.map(item => {
    const details = compact(productDetails(item.props), 130);
    const date = productPurchasedOn(item.props);
    return ['#' + item.id, label, details, date].filter(Boolean).join(' · ');
  });
  if (ids.length > visible.length) rows.push(fa ? `و ${ids.length - visible.length} بستهٔ دیگر` : `and ${ids.length - visible.length} more packs`);
  const button = (id, text) => [{ text, callback_data: `finish:${fa ? 'fa' : 'en'}:${token}:${id}` }];
  const keyboard = visible.map(item => button(item.id,
    compact([fa ? 'تمام شد' : 'Finish', '#' + item.id, item.props.مقدار, label].filter(Boolean).join(' '), 58)));
  if (!ids.length) keyboard.push(button('add', fa ? '🛒 لیست خرید' : '🛒 Add to shopping'));
  if (ids.length > 1) keyboard.push(button('all', fa ? `هر ${ids.length} بسته تمام شد` : `Finish all ${ids.length} packs`));
  keyboard.push(button(0, fa ? 'لغو' : 'Cancel'));
  return {
    ...reply(owner, [text, ...rows].join('\n')),
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: keyboard },
  };
}

async function prompt(db, owner, messageId, revision, fa, choices, last, name) {
  const token = crypto.randomUUID().replaceAll('-', '');
  const ids = choices.map(item => item.id);
  const result = await claimMessage(db, owner, messageId, revision, token, { ids, last, name }).run();
  if (!result.meta.changes) return reply(owner, fa ? 'این پیام تکراری است. دوباره بفرستید.' : 'Old message. Send a new request.');
  return packMessage(owner, fa, token, choices, last, name);
}

// Work out what «تموم شد» on a review card means for each named product. Products
// with several matching packs are left for the pack chooser.
export function planFinish(state, items) {
  const plan = { finish: [], add: [], listed: [], missing: [], packs: [] };
  const seen = new Set();
  for (const { name, details } of items) {
    const key = productKey(name);
    const family = state.inventory.filter(item => inFamily(item, key));
    const choices = family.filter(item => matchesProduct(item, details || name, key));
    const id = key + '/' + (details ?? '');
    if (seen.has(id)) continue;
    seen.add(id);
    if (choices.length > 1) plan.packs.push({ name, choices, last: choices.length === family.length });
    else if (choices.length) plan.finish.push({ name, ids: [choices[0].id], last: family.length === 1 });
    else if (family.length) plan.missing.push(name);
    else if (state.shopping.some(row => inFamily(row, key))) plan.listed.push(name);
    else plan.add.push(name);
  }
  return plan;
}

// A pack chooser opened from a card. The card's one-use claim guards the insert,
// so it does not depend on the message high-water mark.
export function packOffer(db, owner, messageId, revision, fa, pack, guard, guardValues) {
  const token = crypto.randomUUID().replaceAll('-', '');
  const choices = JSON.stringify({ ids: pack.choices.map(item => item.id), last: pack.last, name: pack.name });
  return {
    statement: db.prepare(`INSERT INTO telegram_finish_intents
      (owner_id, token, message_id, revision, choices_json, expires_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE ${guard}
      ON CONFLICT(owner_id) DO UPDATE SET token = excluded.token, revision = excluded.revision,
        message_id = max(message_id, excluded.message_id), choices_json = excluded.choices_json,
        expires_at = excluded.expires_at`)
      .bind(owner, token, messageId, revision, choices, now() + promptLifetime, ...guardValues),
    message: packMessage(owner, fa, token, pack.choices, pack.last, pack.name),
  };
}

async function confirm(db, callback, language) {
  if (typeof callback.data !== 'string' || !callback.data.startsWith('finish:')) return null;
  // `settled` tells the webhook to replace the chooser with this result.
  const answer = (text, settled) => ({ method: 'answerCallbackQuery', callback_query_id: callback.id, text, ...settled });
  const match = callbackPattern.exec(callback.data);
  const fa = language ?? (match?.[1] === 'fa');
  const stale = answer(fa ? 'این دکمه دیگر فعال نیست. دوباره بفرستید.' : 'Already handled or expired. Send a new request.');
  const owner = callback.from?.id;
  if (!match || !Number.isSafeInteger(owner) || callback.message?.chat?.type !== 'private' ||
      callback.message.chat.id !== owner) return stale;
  const [, , token, selection] = match;
  if (selection === '0') {
    const claim = await db.prepare(`UPDATE telegram_finish_intents SET token = '', choices_json = '[]', expires_at = 0
      WHERE owner_id = ? AND token = ? AND expires_at > ?`).bind(owner, token, now()).run();
    return claim.meta.changes ? answer(fa ? 'چیزی ثبت نشد.' : 'OK, nothing was saved.', { settled: true }) : stale;
  }
  const pending = await db.prepare(`SELECT revision, choices_json FROM telegram_finish_intents
    WHERE owner_id = ? AND token = ? AND expires_at > ?`).bind(owner, token, now()).first();
  if (!pending) return stale;
  const { ids, last, name } = JSON.parse(pending.choices_json);
  if (!Array.isArray(ids) || !name) return stale;
  const selected = selection === 'all' && ids.length > 1 ? ids
    : selection === 'add' && !ids.length ? []
    : ids.slice(0, maxChoices).includes(Number(selection)) ? [Number(selection)] : null;
  if (!selected) return stale;
  const kitchen = await readKitchen(db);
  if (kitchen.revision !== pending.revision) {
    return answer(fa ? 'موجودی تغییر کرده است. دوباره بفرستید.' : 'The pantry changed. Send a new request.');
  }
  if (!await commit(db, kitchen, owner, { token }, selected, name)) return stale;
  return answer(done(fa, name, selected.length, last && selected.length === ids.length),
    { settled: true, undoRevision: (kitchen.revision ?? -1) + 1 });
}

export async function finishReply(db, message, callback, language) {
  if (callback) return confirm(db, callback, language);
  if (typeof message?.text !== 'string' || message.chat?.type !== 'private' || message.from?.id !== message.chat.id ||
      !Number.isSafeInteger(message.chat.id) || !Number.isSafeInteger(message.message_id)) return null;
  const owner = message.chat.id;
  const messageId = message.message_id;
  const fa = language ?? /\p{Script=Arabic}/u.test(message.text);
  const text = message.text.trim();
  const explicit = command.test(text);
  const add = text.startsWith('+');
  const intent = finishIntent(message.text);
  if (explicit && !intent) return reply(owner, fa ? 'یک کالا بنویسید، مثلاً «شیر تمام شد».' : 'Send one item, e.g. “milk finished”.');
  if (/[\r\n؟?]/u.test(message.text)) return null;
  // Apply the same conservative single-item rules to bare names and explicit additions.
  const raw = add ? text.slice(1).trim() : text;
  const name = intent || (/^[\p{L}\p{N}][\p{L}\p{N}\p{M}‌ '-]*$/u.test(raw) ? finishIntent('/finish ' + raw) : '');
  if (!name) return null;
  const kitchen = await readKitchen(db);
  const { state, revision } = kitchen;
  const key = productKey(name);
  const family = state.inventory.filter(item => inFamily(item, key));
  const choices = add ? [] : family.filter(item => matchesProduct(item, name, key));
  const depleted = !family.length && state.depleted.find(item => item.status === 'active' && matchesProduct(item, name, key));
  const product = identifyProduct(name).name;
  const last = choices.length === family.length;
  if (!choices.length) {
    if (!add && !depleted) return intent ? reply(owner, fa ? 'این کالا در موجودی پیدا نشد.' : 'No matching item in the pantry.') : null;
    if (state.shopping.some(row => inFamily(row, key))) {
      await claimMessage(db, owner, messageId, revision, '').run();
      return reply(owner, fa ? 'قبلاً در لیست خرید است.' : 'Already on your shopping list.');
    }
  }
  if (explicit || (!add && family.length > 1)) return prompt(db, owner, messageId, revision, fa, choices, last, product);
  const ids = choices.map(item => item.id);
  if (!await commit(db, kitchen, owner, { messageId }, ids, add ? name : product)) {
    return reply(owner, fa ? 'پیام تکراری است یا موجودی تغییر کرده است.' : 'Already handled or the pantry changed.');
  }
  return { ...reply(owner, done(fa, product, ids.length, last)), undoRevision: (revision ?? -1) + 1 };
}
