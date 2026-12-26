import { getExpensePeriod } from '../expenses/ledger.mjs';
import { maxPurchaseItems, parsePurchase } from '../purchases/input.mjs';
import { importPurchase } from '../purchases/worker.mjs';
import { extractPantryReceipt, pantryDraft } from '../receipts/pantry-draft.mjs';
import { readSpeech } from '../receipts/list-text.mjs';
import { extractReceipt } from '../receipts/scan.mjs';
import { englishNames } from '../catalogue/names.mjs';
import { exactProductName, productKey } from '../catalogue/items.mjs';
import { ApiError } from '../server/validation.mjs';
import { applyTelegramAction, applyTelegramShopping, readKitchen } from './kitchen.mjs';
import { capture, packOffer, planFinish } from './telegram-finish.mjs';

const token = () => crypto.randomUUID().replaceAll('-', '');
const empty = { store: '', date: null, totalCents: null, items: [] };
const pending = `SELECT id FROM telegram_receipts WHERE chat_id = ? AND expires_at > unixepoch()
  AND NOT EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = 'receipt:telegram:' || telegram_receipts.id)`;
const current = `revision = ? AND id IN (${pending}) AND saving_until <= unixepoch()`;
const stale = fa => ({ stale: true, text: fa ? 'این دکمه دیگر فعال نیست.'
  : 'That draft changed, expired or was already handled. Open the latest preview.' });

function receiptForReview(text, fa) {
  let scan;
  try {
    scan = extractReceipt({ text, language: fa ? 'fa' : 'en' });
  } catch (error) {
    if (!(error instanceof ApiError) || typeof text !== 'string') throw error;
    const single = error.status === 400 && /^[^\r\n]{1,300}$/u.test(text.trim());
    if (!single && error.status !== 422) throw error;
    const fallback = extractPantryReceipt(text, fa);
    if (!fallback || (single && !exactProductName(fallback.items[0].name))) throw error;
    return fallback;
  }
  // Trust a balanced receipt. Otherwise retain labels missed by the price
  // parser, so missing amounts block both "Use sum" and expense submission.
  if (scan.totalCents != null && sum(scan.items) === scan.totalCents) return scan;
  const expanded = extractPantryReceipt(text, fa);
  return expanded?.items.length > scan.items.length &&
    expanded.items.some(row => row.amountCents == null) ? expanded : scan;
}

function scanned(text, fa) {
  const { store, date, items, totalCents } = receiptForReview(text, fa);
  return {
    store, date, totalCents,
    items: items.map(({ name, details, quantity, amountCents, kind }) =>
      ({ name, details, quantity, amountCents, pantry: kind === 'item' })),
  };
}

const stockFields = ({ name, details, brand, quantity, useBy }) => ({ name, details, brand, quantity, useBy });

// Keep just the editable fields. Never save the raw receipt, card footer or OCR source.
export async function createDraft(db, owner, id, text, fa, options) {
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  let record = empty;
  try {
    if (options?.pantryOnly) {
      const items = options.items.map(stockFields);
      const parsed = items.length ? parsePurchase({ date: getExpensePeriod().today, store: 'نامشخص', items }).items : [];
      record = { ...empty, items: parsed, pantryOnly: true };
      if (options.destination === 'shopping') record.destination = 'shopping';
      if (typeof options.sourceText === 'string') record.sourceText = cleanSource(options.sourceText);
      if (options.card) Object.assign(record, { card: true, intent: options.intent ?? null, heard: Boolean(options.heard), photo: options.photo, only: options.only });
    } else record = options?.record ?? scanned(text, fa);
  } catch (error) {
    if (!(error instanceof ApiError) || options?.pantryOnly) throw error;
  }
  // Redeliveries must not overwrite corrections. Only an untouched, blank scan can be replaced.
  await db.prepare(`INSERT INTO telegram_drafts(id, revision, payload)
    SELECT id, ?, ? FROM telegram_receipts WHERE id = ? AND id IN (${pending})
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, revision = excluded.revision, prompt = NULL
    WHERE telegram_drafts.payload = ? AND excluded.payload != telegram_drafts.payload`)
    .bind(token(), JSON.stringify(record), id, owner, JSON.stringify(empty)).run();
  return openDraft(db, owner, id, fa);
}

export async function openDraft(db, owner, id, fa) {
  const draft = await db.prepare(`SELECT * FROM telegram_drafts WHERE id = ? AND id IN (${pending})`).bind(id, owner).first();
  return draft ? preview(draft, fa) : null;
}

const money = cents => cents == null ? '?' : (cents / 100).toFixed(2);
const digits = s => s.replace(/[۰-۹٠-٩]/gu, d => String(d.charCodeAt(0) & 15));
function cleanSource(value) {
  return value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 1600).replace(/[\uD800-\uDBFF]$/u, '');
}

function short(value) {
  const clean = value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').replace(/\s+/gu, ' ').trim();
  return clean.length <= 100 ? clean : clean.slice(0, 99).replace(/[\ud800-\udbff]$/u, '') + '…';
}

function sum(items) {
  if (!items.length || items.some(row => row.amountCents == null)) return null;
  return items.reduce((n, row) => n + row.amountCents, 0);
}

function problem(record, fa) {
  const { items, store, date, totalCents } = record;
  if (!items.length) return fa ? 'متن فیش را بفرستید یا اقلام را یکی‌یکی اضافه کنید.' : 'Paste the receipt text or add items individually.';
  if (sum(items) == null) return fa ? 'قیمت‌های نامشخص را اصلاح کنید.' : 'Edit the lines with missing prices.';
  if (!store || !date) return fa ? 'فروشگاه و تاریخ را کامل کنید.' : 'Fill in the store and date.';
  if (totalCents == null) return fa ? 'مبلغ روی فیش را وارد کنید یا جمع اقلام را تأیید کنید.' : 'Enter the receipt total or confirm the sum of the items.';
  if (sum(items) !== totalCents) return fa ? 'جمع اقلام با مبلغ فیش نمی‌خواند.' : 'The items do not add up to the receipt total.';
  return '';
}

function productName(value, fa) {
  const name = exactProductName(value);
  return name ? (fa ? name : englishNames.get(name) ?? value) : value;
}
const label = (row, fa) => [productName(row.name, fa), row.details, row.quantity]
  .filter(Boolean).join(' · ');
const nameList = (names, fa) => short([...new Set(names)]
  .map(name => productName(name, fa)).join(fa ? '، ' : ', '));

// The bot's one card for typed products, lists and voice notes. Nothing is saved until a tap.
function card(draft, record, fa) {
  const { items, intent, heard, photo, only, sourceText } = record;
  const t = (persian, english) => fa ? persian : english;
  const button = (action, text) => ({ text, callback_data: 'draft:' + draft.revision + ':' + action });
  const fix = button('paste', t('✏️ اصلاح', '✏️ Fix'));
  const cancel = button('cancel', t('لغو', 'Cancel'));
  if (!items.length) {
    const copy = sourceText && sourceText.length <= 256
      ? [{ text: t('کپی متن', 'Copy text'), copy_text: { text: sourceText } }] : [];
    return {
      text: t('🎙 این متن شنیده شد، اما کالایی در آن پیدا نشد:', '🎙 I heard this but found no items:') + '\n' + (sourceText ?? ''),
      reply_markup: { inline_keyboard: [[fix, ...copy, cancel]] },
    };
  }
  const finish = button('finish', t('✅ تمام شد', '✅ Used up'));
  const places = [
    ['stock', button('pantry', t('🥫 موجودی', '🥫 At home'))],
    ['buy', button('shopping', t('🛒 لیست خرید', '🛒 To buy'))],
  ].sort((a, b) => Number(b[0] === intent) - Number(a[0] === intent)).map(([, value]) => value);
  // Once it is clear what happened, only that choice is left.
  const kind = only ?? (intent === 'finish' ? 'finish' : intent ? 'add' : null);
  const actions = kind === 'finish' ? [finish] : kind === 'add' ? places : [finish, ...places];
  const names = items.map(row => short(label(row, fa)));
  const lead = heard ? t('🎙 موارد شنیده‌شده:', '🎙 I heard:') : photo ? t('📷 موارد دیده‌شده:', '📷 I see:')
    : kind === 'finish' ? t('این‌ها تمام شده‌اند؟', 'Used up?') : kind === 'add' ? t('کجا ثبت شوند؟', 'Where should these go?')
      : t('با این‌ها چه کنم؟', 'What should I do with these?');
  return {
    text: names.length === 1 && !heard && !photo && !kind ? t(names[0] + ' چه کنم؟', 'What should I do with ' + names[0] + '?')
      : [lead, ...names.map(name => '• ' + name)].join('\n'),
    reply_markup: { inline_keyboard: [actions, [fix, cancel]] },
  };
}

function preview(draft, fa) {
  const record = JSON.parse(draft.payload);
  if (record.card) return card(draft, record, fa);
  const { store, date, items, totalCents, pantryOnly, sourceText } = record;
  const shopping = record.destination === 'shopping';
  const t = (persian, english) => fa ? persian : english;
  const error = pantryOnly ? '' : problem(record, fa);
  const hasStock = items.some(row => row.pantry);
  const lines = [
    shopping ? t('🛒 فهرست خرید', '🛒 Shopping list')
      : pantryOnly ? t('🧺 موجودی خانه', '🧺 Pantry items')
      : '🧾 ' + (short(store) || t('فروشگاه؟', 'Store?')) + ' · ' + (date || t('تاریخ؟', 'Date?')),
    ...items.map((row, i) => {
      const label = short([row.name, row.details, row.quantity].filter(Boolean).join(' · '));
      return `${i + 1}. ${label}` + (pantryOnly ? '' : ' — ' + money(row.amountCents)) + (row.pantry ? '' : ' ◇');
    }),
    items.some(row => !row.pantry) && t('◇ فقط هزینه', '◇ Expense only'),
    !pantryOnly && items.length && t('جمع اقلام', 'Item sum') + ' CHF ' + money(sum(items)) + ' · ' + t('فیش', 'Receipt') + ' CHF ' + money(totalCents),
    pantryOnly && !items.length && t('متن خوانده شد. «اصلاح متن» را بزنید و اقلام را بنویسید.',
      'Transcription is ready. Tap Edit text and enter the items.'),
    shopping ? t('فقط فهرست خرید به‌روز می‌شود. موجودی و هزینه‌ها تغییری نمی‌کنند.',
      'Only the shopping list will change. Pantry and expenses stay the same.')
      : pantryOnly ? t('فقط موجودی ثبت می‌شود. هزینه‌ای اضافه نمی‌شود.', 'Pantry only. No expense will be recorded.')
      : error ? '⚠️ ' + error : t('پیش از ثبت، اقلام و مبلغ را بررسی کنید.', 'Check the items and prices before saving.'),
    !shopping && hasStock && !date && t('تاریخ موجودی، امروز است.', 'Pantry date defaults to today.'),
  ];
  const button = (action, text) => ({ text, callback_data: 'draft:' + draft.revision + ':' + action });
  const keyboard = [];
  if (!error && !pantryOnly) keyboard.push([button('save', t('✅ ثبت خرید', '✅ Save purchase') + ' · CHF ' + money(totalCents))]);
  if (shopping && items.length) keyboard.push([button('shopping', t('🛒 افزودن به فهرست خرید', '🛒 Add to shopping list'))]);
  else if (hasStock) keyboard.push([button('pantry', t('🥫 فقط موجودی، بدون هزینه', '🥫 Pantry only · no expense'))]);
  if (draft.payload === JSON.stringify(empty)) keyboard.push([{ text: t('🔄 اسکن دوباره', '🔄 Scan again'), callback_data: 'rescan:' + draft.id.slice(0, 32) }]);
  if (!pantryOnly && !record.open) {
    // Offer what is still missing. Every other correction waits behind one button.
    const next = !items.length ? ['add', 'paste'] : sum(items) == null ? ['edit'] : !store || !date ? [!store && 'store', !date && 'date', !date && 'today']
      : totalCents == null ? ['sum', 'total'] : error ? ['edit', 'total'] : [];
    const names = { add: t('➕ افزودن قلم', '➕ Add item'), paste: t('متن فیش', 'Paste receipt'), edit: t('اصلاح قیمت', 'Fix a price'),
      store: t('فروشگاه', 'Store'), date: t('تاریخ', 'Date'), today: t('امروز', 'Today'), total: t('مبلغ فیش', 'Receipt total'), sum: t('تأیید جمع', 'Use sum') };
    if (next.length) keyboard.push(next.filter(Boolean).map(action => button(action, names[action])));
    keyboard.push([button('more', t('✏️ اصلاح', '✏️ Fix')), button('cancel', t('لغو', 'Cancel'))]);
    return { text: lines.filter(Boolean).join('\n'), reply_markup: { inline_keyboard: keyboard } };
  }
  if (!pantryOnly) {
    keyboard.push([button('store', t('فروشگاه', 'Store')), button('date', t('تاریخ', 'Date')), button('today', t('امروز', 'Today'))]);
    const costs = [button('total', t('مبلغ فیش', 'Receipt total'))];
    if (totalCents == null && sum(items) != null) costs.push(button('sum', t('تأیید جمع', 'Use sum')));
    if (items.length) costs.push(button('stock', t('تغییر نوع قلم', 'Stock or expense')));
    keyboard.push(costs);
  }
  const edits = [];
  if (items.length) edits.push(button('edit', t('✏️ ویرایش', '✏️ Edit item')), button('remove', t('حذف قلم', 'Remove item')));
  if (items.length < maxPurchaseItems) edits.push(button('add', t('➕ افزودن', '➕ Add item')));
  keyboard.push(edits);
  const cancel = [button('cancel', t('لغو پیش‌نویس', 'Discard draft'))];
  if (!pantryOnly) cancel.unshift(button('paste', t('متن فیش', 'Paste receipt')));
  else if (!items.length || sourceText) {
    const edit = [button('paste', t('اصلاح متن', 'Edit text'))];
    if (sourceText && sourceText.length <= 256) {
      edit.push({text:t('کپی متن', 'Copy text'), copy_text:{text:sourceText}});
    }
    keyboard.push(edit);
  }
  keyboard.push(cancel);
  const body = lines.filter(Boolean).join('\n');
  const excerpt = sourceText?.slice(0, Math.max(0, Math.min(500, 3750 - body.length))).replace(/[\uD800-\uDBFF]$/u, '');
  const original = excerpt ? t('متن اولیه برای بررسی', 'Original text for review') + '\n' + excerpt +
    (excerpt.length < sourceText.length ? '…' : '') + '\n\n' : '';
  return { text: original + body, reply_markup: { inline_keyboard: keyboard } };
}

const prompts = {
  store: ['نام فروشگاه را بنویسید.', 'Send the store name.'],
  date: ['تاریخ میلادی را مثل ۲۱.۱۲.۲۰۲۶ بنویسید.', 'Send the date, e.g. 21.12.2026 or 2026-12-21.'],
  total: ['مبلغ نهایی فیش را به فرانک بنویسید، مثلاً ۱۲٫۴۰.', 'Send the printed total in CHF, e.g. 12.40.'],
  paste: ['متن کامل فیش را با هر قلم و قیمتش در یک سطر بفرستید. این متن جایگزین پیش‌نویس می‌شود.',
    'Paste the full receipt, one item and price per line. This replaces the draft.'],
  add: ['نام و قیمت را بفرستید، مثل «شیر ۲٫۵۰». برای موجودی فقط نام هم کافی است.',
    'Send the item and price, e.g. Milk | Bio 1L 2.50. For pantry only, a name is enough.'],
  edit: ['شمارهٔ سطر و قیمت جدید را بفرستید، مثل «۱ ۲٫۵۰». برای جایگزینی کل سطر بنویسید «۱ شیر | یک لیتر ۲٫۵۰».',
    'Send the line number and price, e.g. 1 2.50. To replace the full line, send 1 Milk | Bio 1L 2.50.'],
  remove: ['شمارهٔ سطری را که می‌خواهید حذف کنید بفرستید.', 'Send the number of the line to remove.'],
  stock: ['شمارهٔ سطر را بفرستید تا بین «فقط هزینه» و «افزودن به موجودی» جابه‌جا شود.',
    'Send the line number to switch between expense only and adding to the pantry.'],
};

function fixPrompt(draft, record, fa, invalid) {
  const { items, heard, sourceText } = record;
  const list = items.length
    ? items.map(row => row.details ? [label({ name: row.name }, fa), row.details, row.quantity].filter(Boolean).join(' | ')
      : [row.quantity, label({ name: row.name }, fa)].filter(Boolean).join(' ')).join('\n')
    : sourceText ?? '';
  const lead = (invalid ? (fa ? 'انجام نشد. ' : 'That didn’t work. ') : '') +
    (fa ? 'فهرست درست را بفرستید؛ هر کالا در یک سطر.' : 'Send the corrected list, one item per line.');
  const original = heard && sourceText ? '\n' + (fa ? 'متن ویس: ' : 'Voice text: ') + sourceText.slice(0, 500) : '';
  return {
    text: lead + (list ? '\n\n' + list + '\n' : '') + original + '\n🧾 #' + draft.prompt,
    ...(list ? { entities: [{ type: 'pre', offset: lead.length + 2, length: list.length }], prefill: list } : {}),
    ask: 'draft:' + draft.prompt,
  };
}

function promptMessage(draft, fa, invalid = false) {
  const record = JSON.parse(draft.payload);
  if (record.card) return fixPrompt(draft, record, fa, invalid);
  const { store, date, pantryOnly, sourceText } = record;
  const title = [short(store), date, '#' + draft.prompt].filter(Boolean).join(' · ');
  const retry = invalid ? (fa ? 'ورودی را بررسی و دوباره ارسال کنید. ' : 'Check that entry and try again. ') : '';
  let instruction = prompts[draft.field][fa ? 0 : 1];
  if (pantryOnly && draft.field === 'paste') instruction = fa
    ? (sourceText ? 'متن زیر را کپی کنید، اصلاح کنید و بفرستید.' : 'فهرست اصلاح‌شده را بفرستید. هر کالا را در یک سطر بنویسید.')
    : (sourceText ? 'Copy the text below, make your changes, then send it.' : 'Send the corrected list, one item per line.');
  if (pantryOnly && draft.field === 'add') instruction = fa ? 'نام قلم را بفرستید، مثلاً «شیر | بدون لاکتوز | ۱ لیتر».' : 'Send an item, e.g. Milk | Lactose free | 1 L.';
  if (pantryOnly && draft.field === 'edit') instruction = fa ? 'شماره و نام قلم را بفرستید، مثلاً «۱ شیر | بدون لاکتوز | ۱ لیتر».' : 'Send the line number and item, e.g. 1 Milk | Lactose free | 1 L.';
  const lead = retry + instruction;
  const editingText = pantryOnly && draft.field === 'paste' && sourceText;
  return {
    text: lead + (editingText ? '\n\n' + sourceText + '\n' : '') + '\n🧾 ' + title,
    ...(editingText ? {entities:[{type:'pre', offset:lead.length + 2, length:sourceText.length}], prefill: sourceText} : {}),
    ask: 'draft:' + draft.prompt,
  };
}

// Reuse the shared purchase parser for decimal amounts, product fields and calendar validation.
function parseLine(item, date = '2000-01-01') {
  return parsePurchase({ store: 'Draft', date, items: [item] });
}

function correct(record, field, reply) {
  const text = reply.trim();
  if (!text || /[\n\r]/u.test(text)) return false;
  if (field === 'store') {
    if (text.length > 100) return false;
    record.store = text;
  } else if (field === 'date') {
    record.date = parseLine({ name: 'Item' }, text).date;
  } else if (field === 'total') {
    record.totalCents = parseLine({ name: 'Item', amount: text }).items[0].amountCents;
  } else {
    const num = digits(text.split(/\s/u)[0]);
    if (field !== 'add' && !/^\d+$/.test(num)) return false;
    const index = field === 'add' ? record.items.length : Number(num) - 1;
    const old = record.items[index];
    if (field !== 'add' && !old) return false;
    if (field === 'remove' || field === 'stock') {
      if (!/^\d+$/.test(digits(text))) return false;
      if (field === 'remove') record.items.splice(index, 1);
      else if (old.amountCents >= 0) old.pantry = !old.pantry;
      else return false;
    } else {
      if (index >= maxPurchaseItems) return false;
      const value = field === 'add' ? text : text.replace(/^\S+\s+/u, '');
      if (field === 'edit' && value === text) return false;
      const price = !record.pantryOnly && /(?:^|\s)([-+−]?[0-9۰-۹٠-٩]+(?:[.,٫][0-9۰-۹٠-٩]+)?)$/u.exec(value);
      if (!record.pantryOnly && !price && /(?:^|\s)[-+−]?\p{N}+[.,٫]\S*$/u.test(value)) return false;
      const label = price ? value.slice(0, price.index).trim() : value;
      if (!label && !old) return false;
      const [name, details, quantity = old?.quantity, ...other] = label ? label.split('|') : [old.name];
      if (other.length || !/\p{L}/u.test(name)) return false;
      const item = parseLine({ name, amount: price ? price[1] : undefined, details, quantity }).items[0];
      if (!label) record.items[index] = { ...old, amountCents: item.amountCents, pantry: old.pantry && item.pantry };
      else record.items[index] = { ...item, amountCents: item.amountCents ?? old?.amountCents, pantry: (old?.pantry ?? true) && item.pantry };
    }
  }
  return true;
}

async function saveShopping(db, owner, draft, items, fa) {
  if (!items.length) return preview(draft, fa);
  const key = 'receipt:telegram:' + draft.id;
  const claimed = `EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = ? AND attempt = ?)
    AND EXISTS (SELECT 1 FROM telegram_drafts WHERE revision = ?)`;
  try {
    for (let retry = 0; retry < 6; retry++) {
      const { state, revision } = await readKitchen(db);
      const undo = capture(state, [...new Set(items.map(row => productKey(row.name)))]);
      const { finished, ...counts } = applyTelegramShopping(state, items);
      const next = (revision ?? -1) + 1;
      const attempt = token();
      // The revision checks, one-use claim, state and draft removal commit
      // together. A competing save cannot use this attempt's write guard.
      const [claim] = await db.batch([
        db.prepare(`INSERT INTO purchase_imports (import_key, fingerprint, attempt, result_json)
          SELECT ?, ?, ?, ? FROM telegram_drafts WHERE ${current}
            AND (SELECT revision FROM kitchen_state WHERE id = 1) IS ?
          ON CONFLICT(import_key) DO NOTHING`)
          .bind(key, 'shopping:' + draft.revision, attempt, JSON.stringify({ destination: 'shopping', ...counts }),
            draft.revision, owner, revision),
        // Stock left the pantry, so this can be undone.
        ...(finished.length ? [db.prepare(`INSERT INTO telegram_actions (owner_id, revision, undo_json, expires_at)
          SELECT ?, ?, ?, unixepoch()+300 WHERE ${claimed}
          ON CONFLICT(owner_id) DO UPDATE SET revision = excluded.revision,
            undo_json = excluded.undo_json, expires_at = excluded.expires_at`)
          .bind(owner, next, undo, key, attempt, draft.revision)] : []),
        db.prepare(`INSERT INTO kitchen_state (id, revision, payload)
          SELECT 1, 0, ? WHERE ${claimed}
          ON CONFLICT(id) DO UPDATE SET revision = revision + 1, payload = excluded.payload`)
          .bind(JSON.stringify(state), key, attempt, draft.revision),
        db.prepare(`DELETE FROM telegram_receipts WHERE id = ? AND chat_id = ? AND ${claimed}`)
          .bind(draft.id, owner, key, attempt, draft.revision),
      ]);
      if (claim.meta.changes) {
        const { added, existing } = counts;
        const removed = finished.length
          ? (fa ? '\n📦 از موجودی برداشته شد: ' : '\n📦 Removed from the pantry: ') + nameList(finished, fa) : '';
        return {
          text: (fa
            ? `✅ فهرست خرید به‌روز شد. ${added} قلم جدید` + (existing ? `، ${existing} قلم از قبل در فهرست بود.` : '.')
            : `✅ Shopping list updated · ${added} new` + (existing ? ` · ${existing} already listed` : '')) + removed,
          ...(finished.length && { reply_markup: { inline_keyboard: [[
            { text: fa ? '↩️ بازگرداندن' : '↩️ Undo', callback_data: 'undo:' + next }]] } }),
        };
      }
      const valid = await db.prepare(`SELECT 1 FROM telegram_drafts WHERE ${current}`).bind(draft.revision, owner).first();
      if (!valid) return stale(fa);
    }
  } catch { /* A failed batch leaves the original draft available for retry. */ }
  const retry = await openDraft(db, owner, draft.id, fa);
  if (!retry) return stale(fa);
  retry.text = (fa ? 'فهرست خرید ثبت نشد. دوباره تلاش کنید.' : 'Could not update the shopping list. Try again.') + '\n' + retry.text;
  return retry;
}

// «بخریم» and «تموم شد» on a card. The one-use claim, kitchen write, undo record,
// pack chooser and draft removal commit together.
async function saveCard(db, owner, draft, record, fa, finish, messageId) {
  const key = 'receipt:telegram:' + draft.id;
  const claimed = `EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = ? AND attempt = ?)
    AND EXISTS (SELECT 1 FROM telegram_drafts WHERE revision = ?)`;
  const t = (persian, english) => fa ? persian : english;
  const line = (persian, english, names) => names.length && t(persian, english) + ': ' + nameList(names, fa);
  try {
    for (let retry = 0; retry < 6; retry++) {
      const { state, revision } = await readKitchen(db);
      const keys = [...new Set(record.items.map(row => productKey(row.name)))];
      const undo = capture(state, keys);
      const before = JSON.stringify(state);
      let lines, pack, rest = [];
      if (finish) {
        const plan = planFinish(state, record.items);
        for (const row of plan.finish) applyTelegramAction(state, row.ids, row.name);
        for (const name of plan.add) applyTelegramAction(state, [], name);
        [pack, ...rest] = plan.packs;
        lines = [
          line('✅ تمام شد و به لیست خرید اضافه شد', '✅ Finished and on your list', plan.finish.filter(row => row.last).map(row => row.name)),
          line('✅ یک بسته تمام شد و هنوز موجود است', '✅ One pack finished, more left', plan.finish.filter(row => !row.last).map(row => row.name)),
          line('🛒 در موجودی نبود و به لیست خرید اضافه شد', '🛒 Not in the pantry, added to your list', plan.add),
          line('قبلاً در لیست خرید بود', 'Already on your list', plan.listed),
          line('در موجودی پیدا نشد', 'No matching pack in the pantry', plan.missing),
          ...rest.map(row => t(`${row.name} چند بسته دارد. جداگانه بنویسید «${row.name} تمام شد».`,
            `${nameList([row.name], fa)} has several packs. Send “${nameList([row.name], fa)} finished” for it.`)),
        ];
      } else {
        const listed = new Set(state.shopping.map(row => productKey(row.text)));
        const { finished } = applyTelegramShopping(state, record.items);
        lines = [
          line('🛒 به لیست خرید اضافه شد', '🛒 Added to your shopping list', record.items.filter(row => !listed.has(productKey(row.name))).map(row => row.name)),
          line('🛒 قبلاً در لیست خرید بود', '🛒 Already on your shopping list', record.items.filter(row => listed.has(productKey(row.name))).map(row => row.name)),
          line('📦 از موجودی برداشته شد', '📦 Removed from the pantry', finished),
        ];
      }
      const changed = JSON.stringify(state) !== before;
      const next = changed ? (revision ?? -1) + 1 : revision ?? -1;
      const attempt = token();
      const guard = [key, attempt, draft.revision];
      const offer = pack && packOffer(db, owner, messageId ?? 0, next, fa, pack, claimed, guard);
      const [claim] = await db.batch([
        db.prepare(`INSERT INTO purchase_imports (import_key, fingerprint, attempt, result_json)
          SELECT ?, ?, ?, ? FROM telegram_drafts WHERE ${current}
            AND (SELECT revision FROM kitchen_state WHERE id = 1) IS ?
          ON CONFLICT(import_key) DO NOTHING`)
          .bind(key, 'card:' + draft.revision, attempt, JSON.stringify({ destination: finish ? 'finish' : 'shopping' }),
            draft.revision, owner, revision),
        ...(changed ? [
          db.prepare(`INSERT INTO telegram_actions (owner_id, revision, undo_json, expires_at)
            SELECT ?, ?, ?, unixepoch()+300 WHERE ${claimed}
            ON CONFLICT(owner_id) DO UPDATE SET revision = excluded.revision,
              undo_json = excluded.undo_json, expires_at = excluded.expires_at`)
            .bind(owner, next, undo, ...guard),
          db.prepare(`INSERT INTO kitchen_state (id, revision, payload)
            SELECT 1, 0, ? WHERE ${claimed}
            ON CONFLICT(id) DO UPDATE SET revision = revision + 1, payload = excluded.payload`)
            .bind(JSON.stringify(state), ...guard),
        ] : []),
        ...(offer ? [offer.statement] : []),
        db.prepare(`DELETE FROM telegram_receipts WHERE id = ? AND chat_id = ? AND ${claimed}`)
          .bind(draft.id, owner, ...guard),
      ]);
      if (claim.meta.changes) {
        const body = lines.filter(Boolean).join('\n');
        // Only the chooser to show: it takes the card's place.
        if (!body) return { text: offer.message.text, reply_markup: offer.message.reply_markup };
        return {
          text: body,
          ...(changed ? { reply_markup: { inline_keyboard: [[{ text: t('↩️ بازگرداندن', '↩️ Undo'), callback_data: 'undo:' + next }]] } } : {}),
          ...(offer ? { followUp: offer.message } : {}),
        };
      }
      const valid = await db.prepare(`SELECT 1 FROM telegram_drafts WHERE ${current}`).bind(draft.revision, owner).first();
      if (!valid) return stale(fa);
    }
  } catch { /* A failed batch leaves the card available for retry. */ }
  const retry = await openDraft(db, owner, draft.id, fa);
  if (!retry) return stale(fa);
  retry.text = t('ثبت نشد. دوباره تلاش کنید.', 'Could not save. Try again.') + '\n' + retry.text;
  return retry;
}

// A reply to the fix prompt replaces the card's list. «|» keeps explicit details.
function fixedCard(record, value) {
  let intent = record.intent;
  const items = value.split(/\r?\n/u).flatMap(row => {
    if (row.includes('|')) {
      const [name, details, quantity] = row.split('|').map(part => part.trim());
      return name ? [{ name, details, quantity }] : [];
    }
    const said = readSpeech(row);
    intent = said.intent ?? intent;
    return said.items;
  });
  if (!items.length || items.length > maxPurchaseItems) return null;
  return { ...record, intent, heard: false, sourceText: cleanSource(value),
    items: parsePurchase({ date: getExpensePeriod().today, store: 'نامشخص', items }).items };
}

async function save(db, owner, draft, record, fa, pantry) {
  if (pantry) {
    const items = record.items.filter(row => row.pantry).map(stockFields);
    if (!items.length) return preview(draft, fa);
    record = { store: record.store || 'نامشخص', date: record.date || getExpensePeriod().today, items };
  } else if (record.pantryOnly || problem(record, fa)) return preview(draft, fa);
  else {
    const { store, date, totalCents, items } = record;
    record = { store, date, totalCents, items };
  }
  // Serialize save against concurrent edits/cancel. The import key also covers the website and retries.
  const claim = await db.prepare(`UPDATE telegram_drafts SET saving_until = unixepoch()+60
    WHERE ${current}`).bind(draft.revision, owner).run();
  if (!claim.meta.changes) return stale(fa);
  let result;
  try {
    result = await importPurchase(db, { ...record, receiptId: 'telegram:' + draft.id });
  } catch {
    await db.prepare('UPDATE telegram_drafts SET saving_until=0 WHERE revision=?').bind(draft.revision).run();
    const retry = await openDraft(db, owner, draft.id, fa);
    if (!retry) return stale(fa);
    retry.text = (fa ? 'ثبت نشد. فیش را بررسی و دوباره تلاش کنید.' : 'Could not save. Check the receipt and try again.') + '\n' + retry.text;
    return retry;
  }
  await db.prepare('DELETE FROM telegram_receipts WHERE id=? AND chat_id=?').bind(draft.id, owner).run();
  if (JSON.parse(draft.payload).card) {
    // A pantry import also settles shopping requests, so it has no safe undo.
    const names = nameList(record.items.map(row => row.name), fa);
    return { text: (fa ? '🥫 به موجودی اضافه شد: ' : '🥫 Added to the pantry: ') + names };
  }
  if (pantry) {
    const count = result.items - (result.historical ?? 0);
    return { text: fa ? `✅ ${count} قلم به موجودی اضافه شد. هزینه‌ای ثبت نشد.` : `✅ Saved ${count} pantry items. No expense recorded.` };
  }
  return { text: (fa ? '✅ خرید ثبت شد' : '✅ Saved') + ' · ' + short(record.store) + ' · CHF ' + money(record.totalCents) };
}

export async function draftReply(db, owner, message, callback, fa) {
  const data = callback?.data;
  const isButton = typeof data === 'string' && data.startsWith('draft:');
  const source = message?.reply_to_message;
  // No implicit "waiting for input" state. Regular chat messages must remain normal commands.
  const marker = source?.from?.is_bot && typeof source.text === 'string' && /\n🧾 [^\n]*#([a-f0-9]{16})$/u.exec(source.text);
  if (!isButton && (!marker || typeof message.text !== 'string')) return null;
  const sender = callback ?? message;
  const chat = (callback?.message ?? message)?.chat;
  if ((sender.from && sender.from.id !== owner) || (chat && (chat.type !== 'private' || chat.id !== owner))) return stale(fa);
  const match = isButton && /^draft:([a-f0-9]{32}):([a-z]+)$/u.exec(data);
  if (isButton && !match) return stale(fa);
  const selector = isButton ? 'revision=?' : 'prompt=? AND prompt_until > unixepoch()';
  const draft = await db.prepare(`SELECT * FROM telegram_drafts WHERE ${selector}
    AND id IN (${pending}) AND saving_until <= unixepoch()`).bind(isButton ? match[1] : marker[1], owner).first();
  if (!draft) return stale(fa);
  const field = isButton ? match[2] : draft.field;
  let record = JSON.parse(draft.payload);
  const shopping = record.destination === 'shopping';
  if (record.card) {
    if (isButton && !['shopping', 'finish', 'pantry', 'cancel', 'paste'].includes(field)) return stale(fa);
    if (isButton && (field === 'shopping' || field === 'finish')) {
      return record.items.length
        ? saveCard(db, owner, draft, record, fa, field === 'finish', callback.message?.message_id) : stale(fa);
    }
  } else if (field === 'finish') return stale(fa);
  if (record.pantryOnly && !record.card && ![shopping ? 'shopping' : 'pantry', 'cancel', 'add', 'edit', 'remove', 'paste'].includes(field)) return stale(fa);
  if (field === 'shopping') return shopping && isButton ? saveShopping(db, owner, draft, record.items, fa) : stale(fa);
  if (isButton && (field === 'save' || field === 'pantry')) return save(db, owner, draft, record, fa, field === 'pantry');
  if (isButton && field === 'cancel') {
    const removed = await db.prepare(`DELETE FROM telegram_receipts WHERE id IN
      (SELECT id FROM telegram_drafts WHERE ${current})`).bind(draft.revision, owner).run();
    if (!removed.meta.changes) return stale(fa);
    if (record.card) return { text: fa ? 'چیزی ثبت نشد.' : 'OK, nothing was saved.' };
    if (shopping) return { text: fa ? 'پیش‌نویس حذف شد. فهرست خرید تغییری نکرد.' : 'Draft discarded. Shopping list unchanged.' };
    return { text: fa ? 'فیش حذف شد. هزینه‌ای ثبت نشد.' : 'Receipt discarded. No expense recorded.' };
  }
  if (isButton && Object.hasOwn(prompts, field)) {
    const prompt = token().slice(-16);
    const changed = await db.prepare(`UPDATE telegram_drafts SET prompt=?, field=?, prompt_until=unixepoch()+600
      WHERE ${current}`).bind(prompt, field, draft.revision, owner).run();
    return changed.meta.changes ? promptMessage({ ...draft, field, prompt }, fa) : stale(fa);
  }
  if (isButton) {
    if (field === 'more' && !record.pantryOnly) record.open = true;
    else if (field === 'today') record.date = getExpensePeriod().today;
    else if (field === 'sum' && record.totalCents == null && sum(record.items) != null) record.totalCents = sum(record.items);
    else return stale(fa);
  } else {
    try {
      if (field === 'paste' && record.card) {
        record = fixedCard(record, message.text);
        if (!record) return promptMessage(draft, fa, true);
      } else if (field === 'paste' && record.pantryOnly) {
        const {items} = await pantryDraft(null, {
          text:message.text, language:fa ? 'fa' : 'en', destination:record.destination, source:'transcript',
        });
        record.items = parsePurchase({ date:getExpensePeriod().today, store:'نامشخص', items }).items;
        record.sourceText = cleanSource(message.text);
      } else if (field === 'paste') record = scanned(message.text, fa);
      else if (!correct(record, field, message.text)) return promptMessage(draft, fa, true);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return promptMessage(draft, fa, true);
    }
  }
  const revision = token();
  const payload = JSON.stringify(record);
  const changed = await db.prepare(`UPDATE telegram_drafts SET payload=?, revision=?, prompt=NULL, field=NULL, prompt_until=NULL
    WHERE ${current} AND (? IS NULL OR prompt=?)`)
    .bind(payload, revision, draft.revision, owner, isButton ? null : draft.prompt, draft.prompt).run();
  return changed.meta.changes ? preview({ id: draft.id, revision, payload }, fa) : stale(fa);
}
