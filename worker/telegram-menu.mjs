// Changing stock comes first; each of those takes text, voice, a photo or JSON.
// What people look up most sits right under it, and the rest is one tap further.
const main = [
  [['finish', '✅ تمام شد', '✅ Used up'], ['add', '➕ افزودن', '➕ Add']],
  [['shopping', '🛒 لیست خرید', '🛒 Shopping'], ['stock', '🥫 موجودی', '🥫 Pantry']],
  [['meals', '🍽 پیشنهاد غذا', '🍽 Dinner ideas'], ['more', '📋 بیشتر', '📋 More']],
];
const more = [
  [['spending', '💳 هزینه‌ها', '💳 Spending'], ['price', '🏷️ قیمت', '🏷️ Prices']],
  [['low', '📉 رو به اتمام', '📉 Running low'], ['finished', '📦 تمام‌شده‌ها', '📦 Finished']],
  [['recent', '🆕 تازه‌ها', '🆕 Recent'], ['receipt', '🧾 پیش‌نویس‌ها', '🧾 Drafts']],
  [['undo', '↩️ بازگرداندن', '↩️ Undo'], ['menu', '🌐 English', '🌐 فارسی']],
];
// Phones keep showing the previous keyboard until a new one arrives.
const retired = [
  ['receipt', '🧾 فیش خرید', '🧾 Receipt'], ['receipt', '🧾 عکس فیش', '🧾 Receipt'],
  ['add', '🎙 صدا و متن', '🎙 Voice or list'], ['add', '🎙 ویس یا لیست', '🎙 Voice or list'],
  ['finish', '✅ تموم شد', '✅ Used it up'], ['add', '➕ افزودن به خرید', '➕ Add to shopping'], ['add', '➕ بخریم', '➕ To buy'],
  ['low', '📉 رو به اتمام', '📉 Low stock'], ['finished', '📦 تمام‌شده‌ها', '📦 Finished'], ['more', 'بیشتر', 'More'],
  ['add', '➕ اضافه کن', '➕ Add'], ['meals', '🍽 چی بپزم؟', '🍽 Dinner ideas'], ['finished', '📦 تموم‌شده‌ها', '📦 Finished'],
  ['undo', '↩️ برگردان', '↩️ Undo'],
];

/** Commands for the menu button beside the message field. */
export function menuCommands(fa) {
  const commands = [
    ['finish', 'تمام شد', 'Used up'], ['add', 'افزودن', 'Add'], ['shopping', 'لیست خرید', 'Shopping list'], ['stock', 'موجودی', 'Pantry'],
    ['meals', 'پیشنهاد غذا', 'Dinner ideas'], ['spending', 'هزینه‌ها', 'Spending'], ['undo', 'بازگرداندن آخرین تغییر', 'Undo the last change'], ['more', 'بیشتر', 'More'],
  ];
  return commands.map(([command, persian, english]) => ({ command, description: fa ? persian : english }));
}

export function menuKeyboard(fa) {
  return {
    keyboard: main.map(row => row.map(([, persian, english]) => ({ text: fa ? persian : english }))),
    is_persistent: true,
    resize_keyboard: true,
  };
}

export function moreKeyboard(fa) {
  const rows = more.map(row => row.map(([action, persian, english]) => ({
    text: fa ? persian : english,
    callback_data: 'nav:' + (action === 'menu' ? (fa ? 'en' : 'fa') : action),
  })));
  rows.push([{ text: fa ? '‹ بازگشت' : '‹ Back', callback_data: 'nav:home' }]);
  return { inline_keyboard: rows };
}

function key(text) {
  return text.toLowerCase().replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '')
    .replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\s\u200c]+/gu, ' ').trim();
}

// Reply buttons arrive as plain text. The globe names the destination language.
const shortcuts = new Map();
for (const [action, persian, english] of [...retired, ...main.flat(), ...more.flat()]) {
  shortcuts.set(action, { action, fa: false });
  shortcuts.set(key(persian), { action, fa: action !== 'menu' });
  shortcuts.set(key(english), { action, fa: action === 'menu' });
}
for (const word of ['منو', 'منوی اصلی', 'راهنما', 'شروع']) shortcuts.set(word, { action: 'menu', fa: true });
for (const word of ['help', 'start']) shortcuts.set(word, { action: 'menu', fa: false });
shortcuts.set('هزینه', { action: 'spending', fa: true });
shortcuts.set('فهرست خرید', { action: 'shopping', fa: true });
shortcuts.set('shopping list', { action: 'shopping', fa: false });

export function menuAction(text) {
  if (typeof text !== 'string' || text.length > 512 || /[\r\n]/u.test(text)) return null;
  const value = text.trim();
  const normalized = key(value);
  const button = shortcuts.get(normalized);
  if (button) return { ...button };
  const month = /^(spending|هزینه|هزینه ها) (\d{4}-\d{2})$/u.exec(normalized.replace(/[۰-۹٠-٩]/gu, d => String(d.charCodeAt(0) & 15)));
  if (month) return { action: 'spending', fa: month[1] !== 'spending', query: month[2] };
  const match = /^(price|stock|ق[یي]مت|موجود[یي])\s+(.+)$/iu.exec(value);
  if (!match) return null;
  return { ...shortcuts.get(key(match[1])), query: match[2] };
}

export function menuText(action, fa) {
  const texts = {
    menu: ['چیزی تمام شده یا می‌خواهید چیزی اضافه کنید؟ دکمهٔ آن را بزنید.\nسپس متن، پیام صوتی، عکس یا JSON بفرستید.',
      'Used something up or adding something? Tap its button.\nThen type, talk, or send a photo or JSON.'],
    more: ['سایر بخش‌ها', 'What else?'],
    finish: ['✅ چه چیزی تمام شده است؟\nمتن، پیام صوتی، عکس یا JSON.', '✅ What’s used up?\nText, voice, photo or JSON.'],
    add: ['➕ چه چیزی اضافه شود؟\nمتن، پیام صوتی، عکس (یا فیش) یا JSON.', '➕ What should I add?\nText, voice, photo (receipts too) or JSON.'],
    receipt: ['🧾 فیش‌ها و لیست‌هایی که هنوز ثبت نشده‌اند.', '🧾 Receipts and lists not saved yet.'],
  };
  return texts[action][fa ? 0 : 1];
}
