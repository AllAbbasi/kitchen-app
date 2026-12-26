import { exactProductName } from '../catalogue/items.mjs';

const quantity = /^(?:[\p{N}]+(?:[.,٫/]\p{N}+)?|one|two|three|four|five|six|a|an|half|یک|یه|دو|سه|چهار|پنج|شش|نیم)(?:\s*(?:kilograms?|grams?|lit(?:er|re)s?|packs?|bottles?|cans?|kg|ml|g|l|کیلوگرم|کیلو|گرم|لیتر|میلی[‌ ]?لیتر|تا|عدد|بسته|بطری|قوطی))?\s+(?:of\s+)?/iu;
const stockStart = /^(?:(?:we|i) (?:have|got|bought)|we've got|i've got|در خانه|توی خونه|داریم|دارم)[\s:]+/iu;
const stockEnd = /\s+(?:داریم|دارم|داریمش|خریدم|خریدیم|هست)(?:\s|$)/u;
const shoppingStart = /^(?:shopping(?: list)?\s*:|(?:i |we )?(?:need(?: to (?:buy|get))?|have to buy|must buy|should buy|want to buy)\s+|buy\s+|(?:لیست خرید|فهرست خرید|برای خرید)\s*[:،]\s*|باید\s+)/iu;
const shoppingEnd = /\s+(?:(?:رو |را )?(?:بخرم|بخریم|بخر|بگیرید|بگیرم|بگیریم)|لازم (?:دارم|داریم|است)|نیاز (?:دارم|داریم))(?:\s|$)/u;
const negated = /\b(?:none|without|no|not|don't|doesn't|didn't|already have|removed)\b|(?:^|\s)(?:ندارم|نداریم|نداریمش|نیست|نمیخوام|نمی‌خوام|نمی‌خواه(?:م|یم)|نخر|نخریم|نخرم|لازم نیست|نیاز نیست|نه)(?=\s|$)/iu;
const outOf = /\b(?:out of|ran out|run out|finished|used up)\b|(?:^|\s)(?:تموم|تمام|نمونده|نمانده)(?=\s|$)/iu;
const clause = /[؛;\n!?؟]+|(?<!\p{N})[.,،]+|[.,،]+(?!\p{N})|\s+(?:but|ولی|اما)\s+/iu;
const conjunction = /\s+(?:and|و)\s+/iu;
const speechSpelling = new Map([['تخم مرق', 'تخم‌مرغ'], ['سیب زمینیی', 'سیب‌زمینی'], ['خیار شور', 'خیارشور'], ['patatoes', 'potatoes']]);
// Only repair these ambiguous sounds inside a list containing a known product.
const listSpelling = new Map([['فیارشور', 'خیارشور'], ['فیار شور', 'خیارشور'], ['مرق', 'مرغ']]);
const description = /^(?:ترش|نمکی|شور|شیرین|تند|تازه|محلی|کامل|کم‌چرب|پرچرب|بدمزه|خوشمزه|عجیب|قریب|غریب)$/u;
const tidy = value => value.trim().replace(/[.!؟?]+$/u, '').trim();
const spokenName = value => speechSpelling.get(value.toLowerCase().replace(/[\s‌]+/gu, ' ')) ?? value;
export function knownListName(value) {
  const name = spokenName(value);
  return name === 'خیارشور' || Boolean(exactProductName(name));
}

export function isShoppingList(value) {
  const input = tidy(value);
  return input.split(clause).some(part => {
    const line = tidy(part);
    return !negated.test(line) && (shoppingStart.test(line) || shoppingEnd.test(line));
  });
}

function readItem(line) {
  const prefix = quantity.exec(line)?.[0] ?? '';
  const name = spokenName(line.slice(prefix.length));
  const amount = prefix.trim().replace(/\s+of$/iu, '');
  const prepared = /^(.+)\s+(سرخ|سوق)[‌\s]+شده$/u.exec(name);
  if (prepared && !knownListName(name)) {
    // Neither misheard word is enough on its own to infer a product.
    const chicken = /^(?:مرغ|مرق|موق)$/u.test(prepared[1]);
    if (chicken || (prepared[2] === 'سرخ' && knownListName(prepared[1]))) {
      return { name: chicken ? 'مرغ' : spokenName(prepared[1]), details: 'سرخ‌شده', quantity: amount };
    }
  }
  return { name, quantity: amount };
}

// Split a run of catalogue names by matching the longest whole product first.
// Require each word to be accounted for, so loose notes and variants stay intact.
function knownRun(line) {
  const words = line.split(/[\s]+/u);
  if (words.length > 65) return [];
  const rows = [];
  let repairs = 0;
  for (let start = 0; start < words.length;) {
    let end = Math.min(start + 10, words.length);
    for (; end > start; end--) {
      const item = readItem(words.slice(start, end).join(' '));
      const correction = listSpelling.get(item.name);
      if (correction) {
        item.name = correction;
        repairs++;
      }
      if (!knownListName(item.name)) continue;
      rows.push(item);
      break;
    }
    if (end === start) {
      const previous = rows.at(-1);
      if (!previous || !description.test(words[start])) return [];
      previous.details = [previous.details, words[start]].filter(Boolean).join(' ');
      end++;
    }
    start = end;
  }
  return repairs < rows.length ? rows : [];
}

export function looksLikePantryList(text) {
  const input = tidy(text);
  if (!input || /[?؟]/u.test(text) || knownListName(input)) return false;
  return stockStart.test(input) || stockEnd.test(input) || conjunction.test(input) ||
    input.split(clause).filter(part => part.trim()).length > 1 || knownRun(input).length > 1;
}

// The Telegram bot asks what to do before saving, so it keeps every product the
// speaker names (finished ones too) and only notes which verb was used.
const word = source => new RegExp('(?<![\\p{L}\\p{M}\\u200c])(?:' + source + ')(?![\\p{L}\\p{M}\\u200c])', 'giu');
const refused = word("نمی[‌ ]?خوا(?:م|یم)|نخر(?:م|یم|ید)?|(?:لازم|نیاز) (?:نیست|ندارم|نداریم)|(?:don['’]?t|do not|no) (?:need|want|buy)(?: to (?:buy|get))?");
const unfinished = word("(?:تموم|تمام)[\\s‌]*(?:نشد(?:ه)?|نکرد(?:م|یم)?)|(?:not|\\w+n['’]t) (?:finished|used up|out|gone)");
const verbs = [
  ['buy', word("shopping(?: list)?\\s*:|(?:(?:i|we) )?(?:need(?: to (?:buy|get))?|have to buy|must buy|should buy|want to buy)|buy|(?:لیست|فهرست) خرید\\s*:?|برای خرید|باید|بخرید|بخریم|بخرم|بخر|بگیرید|بگیریم|بگیرم|بگیر|(?:لازم|نیاز) (?:دارم|داریم|است)|لازمه")],
  ['finish', word("(?:(?:we['’]re|we are|i['’]m|i am) )?(?:all )?out of|(?:(?:we|i)(?:['’]ve| have)? )?(?:ran|run) out(?: of)?|no more|(?:(?:we|i)(?:['’]ve| have)? )?(?:just )?(?:finished|used up)|(?:(?:is|are) )?(?:all )?gone|(?:is|are) (?:all )?(?:finished|out)|تموم(?:[\\s‌]*(?:شده است|شده|شدن|شد|کردیم|کردم|ه))?|تمام[\\s‌]*(?:شده است|شده|شدن|شد|کردیم|کردم|ه)|تمام(?=\\s*$)|ندارم|نداریم|نمونده|نمانده")],
  ['stock', word("(?:(?:we|i) )?bought|(?:we|i)(?:['’]ve)? (?:have|got)|در خانه|توی خونه|خریدم|خریدیم|گرفتم|گرفتیم|داریمش|داریم|دارم|هست")],
];
const filler = /^(?:(?:و|هم|دیگه|دیگر|ما|من|امروز|دیروز|امشب|دیشب|الان|the|some|also|and)(?:\s+|$))+|(?:(?:^|\s+)(?:و|هم|رو|را|دیگه|دیگر|امروز|الان|too|also|and|today))+$/giu;

export function readSpeech(text) {
  const kinds = new Set();
  const items = text.replace(/^\s*\+\s*/u, '').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').split(clause).flatMap(section => {
    let line = tidy(section);
    if (line.search(refused) >= 0 || line.search(unfinished) >= 0) return [];
    for (const [kind, pattern] of verbs) {
      line = line.replace(pattern, () => { kinds.add(kind); return '\n'; });
    }
    return line.split('\n').flatMap(chunk => tidy(chunk).split(conjunction)).flatMap(chunk => {
      const part = tidy(chunk).replace(filler, '').trim();
      if (!/[\p{L}]/u.test(part) || /^(?:no\b|don['’]t\b|نه\s|بدون\s)/iu.test(part)) return [];
      const run = knownRun(part);
      return (run.length ? run : [readItem(part)]).map(item => {
        const base = item.name.replace(/[‌ ]?(?:مون|مان|م)$/u, '');
        return !knownListName(item.name) && knownListName(base) ? { ...item, name: base } : item;
      });
    });
  });
  return { items, intent: kinds.size === 1 ? [...kinds][0] : null };
}

export function readList(text, shopping) {
  if (shopping === 'any') return readSpeech(text).items;
  const sections = text.replace(/^\s*\+\s*/u, '').split(clause);
  return sections.flatMap(section => {
    let line = tidy(section);
    if (shopping) {
      if (!isShoppingList(line) && (/^(?:i|we) (?:already )?have\b/iu.test(line) || stockStart.test(line) || stockEnd.test(line))) return [];
      line = line.replace(shoppingStart, '').replace(shoppingEnd, ' ').trim();
    } else {
      if (outOf.test(line) || isShoppingList(line) || negated.test(line) && !/\bno\s|(?:^|\s)نه\s/iu.test(line)) return [];
      line = line.replace(stockStart, '').replace(stockEnd, ' ').trim();
    }
    // Prefix negation applies to the entire clause, including conjunctions.
    if (/^(?:no\b|don['’]t\b|نه\s|بدون\s)/iu.test(line)) return [];
    return line.split(conjunction).map(tidy).filter(part => part && !negated.test(part)).flatMap(part => {
      const run = knownRun(part);
      return run.length ? run : [readItem(part)];
    });
  });
}
