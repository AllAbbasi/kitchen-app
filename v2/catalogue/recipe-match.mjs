// Matching household recipes against what is at home. Pure functions, no I/O.
//
// Roles
//   main      makes the dish: protein, rice/pasta/bread/legumes, a vegetable named in
//             the title or used in quantity. A dish missing one ranks below every
//             dish that has all of them.
//   secondary counted as "missing", but only as a tiebreak.
//   staple    salt, pepper, water, oil, spices, dried herbs, sugar. Never counted.
// Optional ingredients are never counted either.
import { normalizeFa } from '../../lib/categorize.mjs';
import { identifyProduct } from './items.mjs';

// [class, 'name / alias / alias']. The first entry is the name shown to people.
// A product of the same name in the pantry satisfies it.
const table = [
  ['staple', 'نمک/نمک دریا'], ['staple', 'فلفل/فلفل سیاه/فلفل قرمز/فلفل سفید/فلفل رزماری/فلفل و نمک'],
  ['staple', 'آب/آب جوش/آب گرم/آب سرد/آب ولرم/آب یخ/آبجوش/آب پخت پاستا/آب مرحله دوم/یخ/رنگ مجاز خوراکی/رنگ خوراکی/استراحت'],
  ['staple', 'روغن/روغن مایع/روغن زیتون/روغن کنجد/روغن گیاهی/روغن آفتابگردان/روغن کانولا/روغن ذرت/روغن حیوانی'],
  ['staple', 'شکر/شکر قهوه ای/پودر قند/قند/نبات'],
  ['staple', 'زردچوبه/زرد چوبه/دارچین/چوب دارچین/زیره/زعفران/هل/میخک/سماق/کاری/پاپریکا/گلپر/جوز هندی/آویشن/اورگانو/اوریگانو/رزماری/مرزنگوش/رازیانه/وانیل/شکوفه جوز/زنیان/سیاه دانه/بادیان/گلاب/برگ بو/گرام ماسالا/ادویه/تخم گشنیز/گل محمدی/گل سرخ/پول بیبر/چیلی/عصاره/مایع مگی/پودر'],
  ['staple', 'پودر سیر/پودر پیاز/پودر موسیر/پودر زنجبیل/پودر گشنیز/پودر آویشن/پودر پاپریکا/پودر دارچین/پودر غوره/پودر لیمو/پودر فلفل/سبزی معطر/سبزی خشک/پیاز خشک/سیر خشک/نعنا داغ'],
  ['staple', 'بیکینگ پودر/بکینگ پودر/بیکینگ/جوش شیرین/کاغذ روغنی/چیزهایی که نداری/چربی دست'],

  ['protein', 'مرغ/سینه مرغ/ران مرغ/رون مرغ/ران و سینه مرغ/رون مرغ چرخ/فیله مرغ/سینه/گوشت مرغ/سینه کامل مرغ/مرغ کامل/جوجه/مرغ چرخ کرده/گوشت چرخ کرده مرغ'],
  ['protein', 'بال مرغ/کتف مرغ/کتف/بال/کتف و بال مرغ/بال و کتف مرغ'],
  ['protein', 'بوقلمون/گوشت بوقلمون/سینه بوقلمون'],
  ['protein', 'گوشت چرخ‌کرده/گوشت چرخ کرده/گوشت چرخکرده/چرخ کرده/گوشت چرخی/گوشت گوساله چرخ شده/گوشت گوساله چرخ کرده/گوشت چرخ'],
  ['protein', 'گوشت خورشتی/گوشت خورشی/گوشت قیمه/گوشت بدون استخون خورشتی/گوشت سردست/گوشت قلوه/گوشت ران'],
  ['protein', 'گوشت/گوشت قرمز/گوشت گوسفندی/گوشت گوساله'],
  ['protein', 'ماهیچه/گوشت ماهیچه/ماهیچه گوسفندی/ماهیچه گوساله'],
  ['protein', 'گوشت استیک/استیک/فیله گوساله/فیله گوسفندی/گوشت فیله/گوشت راسته/راسته/فیله مینیون/گوشت استیک تی'],
  ['protein', 'دنده گوسفندی/دنده/شیشلیک'],
  ['protein', 'رون گوسفندی/ران گوسفندی/سردست گوسفندی'],
  ['protein', 'ماهی/فیله ماهی/ماهی سفید/ماهی قزل آلا/قزل آلا/سالمون/ماهی سالمون/ماهی سالامون/شیر ماهی/ماهی شیر/فیله ی ماهی'],
  ['protein', 'ماهی دودی'], ['protein', 'تن ماهی/کنسرو تن ماهی/کنسرو ماهی تن'],
  ['protein', 'میگو'], ['protein', 'سوسیس/کالباس/مرگز/ژامبون/هات داگ/سوسیس هات داگ'], ['protein', 'بیکن'], ['protein', 'پپرونی'],
  ['protein', 'تخم‌مرغ/تخم مرغ/تخم مرغ آب پز/زرده تخم مرغ/سفیده تخم مرغ/زرده تخم/سفیده تخم/زرده/سفیده/تخم'],
  ['protein', 'دل و جگر/جگر/دل'],

  ['base', 'برنج/برنج باسماتی/برنج ایرانی/برنج سفید/برنج شسته/برنج قهوه/برنج دودی'],
  ['base', 'پاستا/پاستای/ماکارونی/اسپاگتی/پنه/فوزیلی/فتوچینی/فوتوچینی/تالیاتله/تالیاتلی/لینگوینی/لینگویینی/فارفاله/ریگاتونی/فیتوچینی/پاپاردله'],
  ['base', 'لازانیا/ورق لازانیا/ورقه لازانیا'], ['base', 'نیوکی'], ['base', 'اورزو'],
  ['base', 'نودل'], ['base', 'نودل برنجی/نودل برنج'], ['base', 'رشته/رشته پلویی/رشته آشی/رشته آش/رشته سوپ/رشته ورمیشل/ورمیشل'],
  ['base', 'لپه'], ['base', 'عدس/دال عدس'], ['base', 'نخود/نخود پخته/کنسرو نخود'],
  ['base', 'لوبیا/لوبیا پخته'], ['base', 'لوبیا سفید/کنسرو لوبیا سفید'], ['base', 'لوبیا قرمز/کنسرو لوبیا قرمز'],
  ['base', 'لوبیا چیتی'], ['base', 'ماش'], ['base', 'کینوا'], ['base', 'بلغور/بلغور گندم'], ['base', 'کوسکوس'],
  ['base', 'جو/جو پوست کنده/جو پرک/جو دوسر/جو دو سر'], ['base', 'پولنتا'],
  ['base', 'نان/نان تازه/نان سنتی/نان مورد علاقه'], ['base', 'نان تست'], ['base', 'نان باگت/باگت'], ['base', 'نان لواش/لواش'],
  ['base', 'نان پیتا/پیتا'], ['base', 'نان تورتیلا/تورتیلا/ترتیلا/نان ترتیلا'], ['base', 'نان همبرگر/نان برگر/نان برگری'],
  ['base', 'نان ساندویچی/نان ساندویچ/نان هات داگ'], ['base', 'خمیر پیتزا/نان پیتزا'],
  ['base', 'خمیر یوفکا/خمیر فیلو/خمیر هزارلا/خمیر پف دار'],
  ['flour', 'آرد/آرد سفید/آرد گندم/آرد نول/آرد سه صفر/آرد همه منظوره'],
  ['other', 'آرد نخودچی'], ['other', 'آرد ذرت/نشاسته/نشاسته ذرت'], ['other', 'آرد سوخاری/پودر سوخاری/پودر نان'],

  ['aroma', 'پیاز/پیاز قرمز/پیاز بنفش/پیاز سفید'], ['aroma', 'سیر'], ['aroma', 'پیازچه/پیازچه و'], ['aroma', 'موسیر'],
  ['aroma', 'زنجبیل'], ['other', 'سیر ترشی/سیرترشی'], ['other', 'پیاز داغ'], ['other', 'پیاز ترشی'],
  ['veg', 'قارچ'], ['veg', 'اسفناج/برگ اسفناج/بیبی اسفناج'], ['veg', 'بادمجان/بادنجان'], ['veg', 'سیب‌زمینی/سیب زمینی/سیبزمینی'],
  ['veg', 'سیب‌زمینی شیرین/سیب زمینی شیرین'], ['veg', 'گوجه‌فرنگی/گوجه فرنگی/گوجه/گوجه گیلاسی'],
  ['veg', 'هویج'], ['veg', 'کدو سبز/کدو'], ['veg', 'کدو حلوایی/کدو تنبل/پوره کدو حلوایی'],
  ['veg', 'فلفل دلمه‌ای/فلفل دلمه ای/فلفل دلمه/فلفل شیرین/فلفل کاپیا/فلفل قرمز کاپیا'],
  ['veg', 'کلم/کلم پیچ/کلم پیچ سفید/کلم سفید'], ['veg', 'کلم قرمز/کلم بنفش/کلم پیچ قرمز'],
  ['veg', 'گل کلم'], ['veg', 'کلم بروکلی/بروکلی'], ['veg', 'کلم چینی'], ['veg', 'کرفس'], ['veg', 'تره فرنگی'],
  ['veg', 'لوبیا سبز'], ['veg', 'نخود فرنگی'], ['veg', 'ذرت/ذرت مکزیکی/بلال'], ['veg', 'بی بی کورن'], ['veg', 'باقالی/باقلا/باقالا/باقلی'],
  ['veg', 'کاهو'], ['veg', 'خیار'], ['veg', 'لبو/چغندر'], ['veg', 'بامیه'], ['veg', 'مارچوبه'], ['veg', 'آووکادو'],
  ['veg', 'شلغم'], ['veg', 'ریواس'], ['veg', 'جوانه ماش/جوانه'], ['veg', 'روکولا'],
  ['herb', 'سبزی/سبزی خرد شده/سبزی تازه/سبزی آش/سبزی قرمه/سبزی قورمه/سبزی پلویی/سبزی کوکو'],
  ['herb', 'جعفری'], ['herb', 'گشنیز'], ['herb', 'شوید'], ['herb', 'نعنا/نعناع'], ['herb', 'ریحان'], ['herb', 'تره'],
  ['herb', 'ترخون'], ['herb', 'مرزه'], ['herb', 'شنبلیله'],

  ['cheese', 'پنیر'], ['cheese', 'پنیر پیتزا'], ['cheese', 'موزارلا/پنیر موزارلا'], ['cheese', 'پنیر پارمسان/پارمسان/پارمزان/پنیر پارمزان'],
  ['cheese', 'پنیر خامه‌ای/پنیر خامه ای/پنیر خامه'], ['cheese', 'پنیر چدار/چدار'], ['cheese', 'پنیر گودا/گودا'],
  ['cheese', 'پنیر فتا/فتا/پنیر سفید'], ['cheese', 'پنیر گرویر/گرویر'], ['cheese', 'پنیر ریکوتا/ریکوتا'],
  ['cheese', 'پنیر ماسکارپونه/ماسکارپونه'],
  ['dairy', 'شیر'], ['dairy', 'خامه/خامه صبحانه/خامه قنادی/خامه ترش'], ['dairy', 'ماست/ماست همزده/ماست چکیده/ماست یونانی'],
  ['dairy', 'کره/کره حیوانی'], ['dairy', 'کشک/کشک مایع'], ['dairy', 'دوغ'],
  ['other', 'شیر نارگیل'], ['other', 'شیر بادام'], ['other', 'کره بادام‌زمینی/کره بادام زمینی/کره بادام'],
  ['other', 'رب گوجه‌فرنگی/رب گوجه فرنگی/رب گوجه/رب'], ['other', 'رب انار'],
  ['other', 'پوره گوجه‌فرنگی/پوره گوجه فرنگی/پوره گوجه/گوجه پوره شده/پاساتا/سس گوجه فرنگی/سس گوجه/آب گوجه'],
  ['other', 'کنسرو گوجه‌فرنگی/کنسرو گوجه فرنگی/کنسرو گوجه'], ['other', 'گوجه خشک/گوجه فرنگی خشک/گوجه گیلاسی خشک'], ['other', 'گوجه سبز'],
  ['other', 'خیارشور/خیار شور'], ['other', 'زیتون'], ['other', 'سس پستو/پستو'], ['other', 'سس سویا/سویا سس'], ['other', 'سس مایونز/مایونز'],
  ['other', 'کچاپ/سس کچاپ/سس گوجه کچاپ'], ['other', 'خردل/سس خردل'], ['other', 'سس فلفل/سس تند/سس چیلی/سس فلفل تند'],
  ['other', 'فلفل تند/فلفل سبز'], ['other', 'سرکه/سرکه بالزامیک/سرکه سفید/سرکه سیب/بالزامیک/آبغوره'],
  ['other', 'آب‌لیمو/آب لیمو/آب لیموترش/آب لیمو ترش/آب لیموی/آب نصف لیمو/آب نصف لیموترش/آب یک لیمو/نصف لیموی'], ['other', 'لیمو/لیمو ترش/لیموترش/لیمو تازه'], ['other', 'لیمو عمانی'],
  ['other', 'آب پرتقال'], ['other', 'آب انار'], ['other', 'آب مرغ/آب قلم/آب گوشت'], ['other', 'ماءالشعیر/دلستر/شراب'],
  ['other', 'گردو'], ['other', 'بادام'], ['other', 'پسته'], ['other', 'بادام زمینی'], ['other', 'بادام هندی'], ['other', 'فندق'],
  ['other', 'کنجد'], ['other', 'ارده'], ['other', 'زرشک'], ['other', 'کشمش'], ['other', 'خرما'], ['other', 'عسل'], ['other', 'شیره'],
  ['other', 'آلو/آلو خشک'], ['other', 'قیسی'], ['other', 'آلبالو'], ['other', 'انار'], ['other', 'پرتقال'], ['other', 'سیب'],
  ['other', 'به'], ['other', 'موز'], ['other', 'انبه'], ['other', 'آناناس'], ['other', 'توت فرنگی'], ['other', 'خلال پرتقال/پوست پرتقال'],
  ['other', 'پوست لیمو'], ['other', 'کمپوت آناناس'], ['other', 'کاپاریس/کبر/ترشی کاپاریس'], ['other', 'خمیر مایه/مایه خمیر/پودر مایه خمیر/پودر خمیر مایه/پودر مایه/مخمر'],
  ['other', 'ژلاتین/پودر ژلاتین'], ['other', 'شکلات'], ['other', 'کاکائو/پودر کاکائو'], ['other', 'قهوه'],
];

// Same words in a recipe line, a title and the pantry.
const colloquial = [
  ['بادوم', 'بادام'], ['بادمجون', 'بادمجان'], ['بادنجون', 'بادمجان'], ['ریحون', 'ریحان'], ['زعفرون', 'زعفران'], ['نون', 'نان'],
  ['هندونه', 'هندوانه'], ['هویچ', 'هویج'], ['روعن', 'روغن'], ['تخم مرخ', 'تخم مرغ'], ['پودرسیر', 'پودر سیر'], ['پور سیر', 'پودر سیر'],
  ['پودرپیاز', 'پودر پیاز'], ['پنیرخامه ای', 'پنیر خامه ای'], ['پنیرموزارلا', 'پنیر موزارلا'], ['زغفران', 'زعفران'], ['پودرمایه', 'پودر مایه'], ['پیمونه', 'پیمانه'], ['دونه', 'دانه'], ['فنجون', 'فنجان'], ['میدونی', 'میدانی'],
];
function fold(value) {
  let text = ` ${normalizeFa(String(value ?? '').normalize('NFC'))} `;
  for (const [from, to] of colloquial) text = text.replaceAll(` ${from} `, ` ${to} `);
  return text.replace(/ (ی|های|ها) /g, ' ').replace(/ (ی|های|ها) /g, ' ').trim();
}

const foods = new Map();
const aliases = [];
for (const [kind, list] of table) {
  const names = list.split('/');
  foods.set(names[0], kind);
  for (const alias of names) aliases.push({ name: names[0], alias: fold(alias) });
}
aliases.sort((a, b) => b.alias.length - a.alias.length);

const units = 'گرم|کیلو|کیلوگرم|عدد|تا|پیمانه|لیوان|فنجان|قاشق|غذاخوری|غذا|خوری|چای|چایی|چایخوری|مرباخوری|سوپخوری|دسته|حبه|بسته|قوطی|کاسه|مشت|شاخه|برگ|تکه|ورق|لیتر|سی|کمی|مقداری|یک|دو|سه|چهار|چند|یه|کم|نصف|نیم|الی|حدود|تقریبا|انتخاب';
const unitWords = new Set(units.split('|'));
const lead = new Set(['برگ', 'مغز', 'خلال', 'دانه', 'فیله', 'تکه', 'پوره', 'کنسرو', 'ساقه', 'حبه', 'بوته', 'بته', 'نصف', 'ورقه', 'اسلایس', 'تعدادی', 'مقداری', 'کمی', 'چند', 'یک', 'یه', 'شاخه', 'دسته']);
const qualifiers = new Set(('تازه متوسط بزرگ کوچک کوچیک ریز درشت خرد شده خورد ساطوری رنده حلقه نگینی خلالی پخته خام آب پز پوست گرفته بدون استخون استخوان تخم مرغ کامل ساده پرچرب کم چرب گرم سرد ولرم داغ برای روی سرو تزئین تزیین پلو مخصوص دلخواه و با یا هم سفید قرمز سبز زرد سیاه لیمویی باسماتی معطر').split(' '));
// Short words that are also the first half of a different product.
const strict = new Set(['شیر', 'سیر', 'سیب', 'آب', 'کره', 'به', 'تخم', 'جو', 'دل', 'بال', 'رب', 'پودر']);

function lookup(words) {
  const text = words.join(' ');
  for (const { name, alias } of aliases) {
    if (text === alias) return name;
    if (!text.startsWith(alias + ' ')) continue;
    if (strict.has(alias) && !text.slice(alias.length + 1).split(' ').every((word) => qualifiers.has(word) || /^\d/.test(word))) continue;
    return name;
  }
  return null;
}

// The canonical food for a product name, or null when the words are not in the table.
function knownFood(value) {
  let words = fold(value).split(' ').filter(Boolean);
  while (words.length > 1 && (unitWords.has(words[0]) || /^\d/.test(words[0])) && !lookup(words)) words = words.slice(1);
  let found = lookup(words);
  while (!found && words.length > 1 && lead.has(words[0])) {
    words = words.slice(1);
    found = lookup(words);
  }
  return found;
}

function unknownName(value) {
  const words = String(value).replace(/\s+/g, ' ').trim().split(' ')
    .filter((word) => word && !/^[\d۰-۹]/.test(word) && !['تازه', 'متوسط', 'بزرگ', 'کوچک', 'خرد', 'شده'].includes(word));
  const text = words.join(' ');
  return text ? identifyProduct(text).name : '';
}

const latin = (value) => String(value).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
  .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.');

// 'big' is enough to make a vegetable the point of the dish, 'small' is a seasoning amount.
function sizeOf(amount) {
  const text = latin(amount).replace(/‌/g, ' ').replace(/(\d)\/(5|۵)/, '$1.5');
  const numbers = (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  let n = numbers.length ? Math.max(...numbers) : /(دو|۲) /.test(text) ? 2 : /سه /.test(text) ? 3 : 1;
  if (/نصف|نیم(?![‌ ]?پز)/.test(text) && !numbers.length) n = 0.5;
  if (/کیلو/.test(text)) return n >= 0.3 ? 'big' : '';
  if (/گرم/.test(text) && numbers.length) return n >= 250 ? 'big' : n <= 60 ? 'small' : '';
  if (/قاشق|حبه|شاخه|کمی|یه کم|سر انگشت|یک پر|چند/.test(text)) return 'small';
  if (/کاسه|دسته/.test(text)) return 'big';
  if (/لیوان|پیمانه|پیمونه|فنجان|فنجون/.test(text)) return n >= 2 ? 'big' : '';
  if (/حدود|بسته|قوطی|مشت|ورق|اسلایس|برش|تکه/.test(text)) return n >= 5 ? 'big' : '';
  return numbers.length || /دو |سه /.test(text) ? (n >= 3 ? 'big' : '') : '';
}

// One recipe line -> the ingredients on it. `alternatives` are "A or B" choices.
export function parseIngredient(line) {
  const text = String(line ?? '').replace(/[‎‏‪-‮⁦-⁩]/g, '').trim();
  const optional = /اختیاری|در صورت (تمایل|دلخواه)|optional/i.test(text);
  const topping = /ته ?‌?دیگ|برای تزئ?ی?ئ?ین|برای تزی[یئ]ن/.test(text);
  const bare = text.replace(/\([^()]*\)/g, ' ').replace(/\([^)]*$/, ' ');
  const split = /^([^:：—–]+?)\s*(?:[:：—–]| - )\s*(.*)$/.exec(bare);
  let head = (split ? split[1] : bare).trim();
  let amount = split ? split[2] : '';
  if (!split) {
    const tail = /^(\D*?[^\d۰-۹\s])\s+((?:[\d۰-۹]|یک |نصف |نیم ).*)$/.exec(head);
    if (tail) [, head, amount] = tail;
    else amount = head;
  }
  head = head.replace(/\s+(به )?(میزان|مقدار)( لازم| دلخواه| کم)?.*$/, '').replace(/\s+اختیاری.*$/, '');
  if (/شامل/.test(head)) head = head.split(/\s+به |\s+شامل/)[0];
  const size = sizeOf(amount);
  const found = [];
  const add = (names) => {
    const unique = [...new Set(names.filter(Boolean))];
    if (!unique.length) return;
    found.push({ name: unique[0], alternatives: unique.slice(1), kind: foods.get(unique[0]) ?? 'other', optional, topping, size });
  };
  for (const segment of head.split(/\s*[،,+\/]\s*/)) {
    const whole = knownFood(segment);
    const joined = segment.split(/\s+و\s+/);
    const parts = joined.length > 1 && joined.every(knownFood) ? joined : [segment];
    for (const part of parts) {
      const choices = part.split(/\s+یا\s+/);
      if (choices.length === 1) {
        add([(parts.length === 1 ? whole : knownFood(part)) ?? unknownName(part)]);
      } else {
        const names = choices.map(knownFood);
        add(names.some(Boolean) ? names : [unknownName(choices[0])]);
      }
    }
  }
  // Dried herbs are seasoning.
  if (/خشک/.test(head)) for (const item of found) if (item.kind === 'herb') item.kind = 'staple';
  return found;
}

// Dishes named after something their title does not spell out.
const titleHints = [
  [/جوجه/, ['مرغ']], [/املت|نیمرو|کوکو|شکشوکا|شاکشوکا|فریتاتا/, ['تخم‌مرغ']], [/قیمه/, ['لپه']],
  [/فسنجا?و?ن/, ['گردو', 'رب انار']], [/(قرمه|قورمه) سبزی/, ['سبزی', 'لوبیا', 'لوبیا قرمز', 'لوبیا چیتی']],
  [/سبزی پلو|کوکو سبزی|(^| )آش( |$)/, ['سبزی']], [/لوبیا ?پلو/, ['لوبیا سبز', 'گوشت چرخ‌کرده', 'گوشت خورشتی', 'گوشت']], [/میرزا ?قاسمی|کشک ب|بورانی بادم/, ['بادمجان']], [/پیتزا/, ['پنیر پیتزا', 'موزارلا']],
  [/کباب|کوبیده/, ['گوشت چرخ‌کرده', 'گوشت']], [/عدسی/, ['عدس']], [/ماکارونی|پاستا|اسپاگتی/, ['پاستا']],
];

// Some source recipes leave out the very thing they are made of.
const titleNeeds = [[/مک اند چیز/, 'پاستا'], [/شیشلیک/, 'دنده گوسفندی']];

// The whole recipe: one entry per food, with its role.
export function classifyRecipe(title, lines) {
  const name = fold(title);
  const hinted = new Set(titleHints.filter(([pattern]) => pattern.test(name)).flatMap(([, ids]) => ids));
  for (const { name: id, alias } of aliases) if (` ${name} `.includes(` ${alias} `)) hinted.add(id);
  if (hinted.has('شیر ماهی') || /شیر ماهی/.test(name)) hinted.delete('شیر');
  const vegetables = /سبزیجات|راتاتویی/.test(name);
  const result = new Map();
  for (const item of (lines ?? []).flatMap(parseIngredient)) {
    const { kind, size } = item;
    const inTitle = [item.name, ...item.alternatives].some((id) => hinted.has(id));
    let role = 'secondary';
    if (kind === 'staple') role = 'staple';
    else if (item.optional || item.topping) role = 'secondary';
    else if (inTitle || (vegetables && kind === 'veg')) role = 'main';
    else if (item.name === 'تخم‌مرغ') role = size === 'big' ? 'main' : 'secondary';
    else if (kind === 'protein' || kind === 'base') role = size === 'small' ? 'secondary' : 'main';
    else if (kind === 'veg' || kind === 'herb' || kind === 'flour') role = size === 'big' ? 'main' : 'secondary';
    const previous = result.get(item.name);
    if (!previous || (role === 'main' && previous.role !== 'main') || (previous.optional && !item.optional)) {
      result.set(item.name, { name: item.name, alternatives: item.alternatives, kind, role, optional: item.optional });
    }
  }
  for (const [pattern, id] of titleNeeds) {
    if (pattern.test(name)) result.set(id, { name: id, alternatives: [], kind: foods.get(id), role: 'main', optional: false });
  }
  const entries = [...result.values()];
  // A salad or a light soup may use a little of everything: its vegetables are the dish.
  if (!entries.some((item) => item.role === 'main')) {
    for (const item of entries) if (item.kind === 'veg' && !item.optional) item.role = 'main';
  }
  return entries;
}

// What the recipe index carries: 'name' or '*main', alternatives joined with '|'.
// Staples and optional ingredients are left out, they never affect the ranking.
export function indexIngredients(title, lines) {
  return classifyRecipe(title, lines)
    .filter((item) => item.role !== 'staple' && !item.optional)
    .map((item) => (item.role === 'main' ? '*' : '') + [item.name, ...item.alternatives].join('|'));
}

// What a pantry product can stand in for, besides itself.
const also = {
  'گوشت چرخ‌کرده': ['گوشت'], 'گوشت خورشتی': ['گوشت'], 'گوشت استیک': ['گوشت'],
  'گوشت': ['گوشت خورشتی'], 'ماهی دودی': [], 'موزارلا': ['پنیر پیتزا', 'پنیر'], 'پنیر پیتزا': ['موزارلا', 'پنیر'],
  'کنسرو گوجه‌فرنگی': ['پوره گوجه‌فرنگی'], 'پوره گوجه‌فرنگی': ['کنسرو گوجه‌فرنگی'],
  'نان تست': ['نان'], 'نان باگت': ['نان'], 'نان لواش': ['نان'], 'نان پیتا': ['نان'], 'نان ساندویچی': ['نان'],
};
// Pantry names that the cookbook's words do not cover.
const pantryNames = {
  'نان نیمه‌سفید': ['نان'], 'نان تیره': ['نان'], 'نان حلقه‌ای': ['نان'], 'گوشت خورشتی گاو': ['گوشت خورشتی', 'گوشت'],
  'روغن آفتابگردان و کانولا': ['روغن'],
};

function provides(value) {
  const { name } = identifyProduct(value);
  const listed = pantryNames[name];
  if (listed) return listed;
  const food = knownFood(value) ?? knownFood(name) ?? name;
  const extra = also[food] ?? (foods.get(food) === 'cheese' ? ['پنیر'] : []);
  return [food, ...extra];
}

const day = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(latin(value ?? '').trim().replaceAll('/', '-'));
  return match && Number(match[1]) > 1700 ? Date.UTC(match[1], match[2] - 1, match[3]) / 86_400_000 : null;
};

// Pantry -> food name -> the most urgent pack. A pack past its use-by date does
// not count as being at home (freezer packs still do: freezing stops the clock).
function stockOf(inventory, today) {
  const now = day(today);
  const stock = new Map();
  for (const { title = '', items } of inventory ?? []) for (const item of items) {
    const props = item.props ?? {};
    const due = [props.مصرف, props.انقضا].map(day).filter((value) => value !== null).sort((a, b) => a - b)[0];
    const frozen = /فریز/.test(title);
    if (due !== undefined && now !== null && due < now && !frozen) continue;
    const bought = day(item.purchasedOn ?? props.خرید);
    const pack = {
      name: item.name,
      days: due === undefined || frozen || now === null ? null : due - now,
      // Only fresh food gets more urgent with age; a bag of rice does not.
      age: bought === null || now === null || !/میوه|لبنیات|گوشت/.test(title) ? 0 : now - bought,
    };
    for (const food of provides(item.name)) {
      const previous = stock.get(food);
      if (!previous || urgency(pack) > urgency(previous) || (urgency(pack) === urgency(previous) && pack.age > previous.age)) stock.set(food, pack);
    }
  }
  return stock;
}

function urgency(pack) {
  if (pack.days !== null && pack.days <= 3) return 3;
  if (pack.days !== null && pack.days <= 7) return 2;
  return pack.age >= 7 ? 1 : 0;
}

const notDinner = /^(دسر و شیرینی|نوشیدنی|مجموعه‌ها|نان)$/;
const notDinnerStart = /^(سس|کته|مربا|ترشی|بچه ترشی|شور|دمنوش|شربت|چای|آبمیوه|حلوا|حریره|پوره بچه)/;
const notDinnerTitle = /(^| )(مربا|ترشی|شور|سس|دمنوش|شربت|اسموتی|کیک|کوکی|دسر|بستنی|شیربرنج|شله زرد|حلوا|پنکیک|پن کیک|وافل|کرپ|گرانولا|اوتمیل|فرنی)( |$)/;

// Recipes whose main ingredients are all at home come first. Within that: what
// should be used up, then fewer missing extras, then more of the pantry used,
// then less time. Dishes with none of their mains at home are left out.
export function rankRecipes(recipes, inventory, today) {
  const stock = stockOf(inventory, today);
  const ranked = [];
  for (const recipe of recipes ?? []) {
    if (recipe.kind === 'collection' || notDinner.test(recipe.category ?? '')) continue;
    const title = fold(recipe.name);
    if (notDinnerStart.test(title) || (notDinnerTitle.test(title) && recipe.category === 'صبحانه')) continue;
    const mains = { have: [], missing: [] };
    const missing = [];
    const used = [];
    let extras = 0;
    for (const entry of recipe.ingredients ?? []) {
      const main = entry.startsWith('*');
      const choices = entry.slice(main ? 1 : 0).split('|');
      const pack = choices.map((choice) => stock.get(choice) ?? stock.get(provides(choice)[0])).find(Boolean);
      if (pack) {
        used.push(pack);
        if (main) mains.have.push(choices[0]);
        else extras += 1;
      } else if (main) mains.missing.push(choices[0]);
      else missing.push(choices[0]);
    }
    if (!mains.have.length) continue;
    const first = used.filter((pack) => urgency(pack) > 0)
      .sort((a, b) => urgency(b) - urgency(a) || (a.days ?? 999) - (b.days ?? 999) || b.age - a.age)[0];
    ranked.push({
      recipe,
      mains,
      missing,
      uses: first && first.days !== null && first.days <= 7 ? { name: first.name, days: first.days } : null,
      tier: first ? urgency(first) : 0,
      share: mains.have.length + extras,
    });
  }
  ranked.sort((a, b) => a.mains.missing.length - b.mains.missing.length
    || b.tier - a.tier
    || a.missing.length - b.missing.length
    || b.share - a.share
    || (a.recipe.time ?? 999) - (b.recipe.time ?? 999)
    || a.recipe.name.localeCompare(b.recipe.name, 'fa'));
  return ranked.map(({ tier, share, ...entry }) => entry);
}
