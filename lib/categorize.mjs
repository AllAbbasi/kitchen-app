// Keyword-based categorization shared by the pantry and the shopping list.
// Only familiar items are guessed; unknown items return null so the UI can ask
// once instead of guessing wrong.

const MEAT = 'گوشت، مرغ و ماهی';
const PRODUCE = 'میوه و سبزیجات';
const DAIRY = 'لبنیات و تخم‌مرغ';
const STAPLES = 'نان، برنج و پاستا';
const READY = 'کنسرو و نیمه‌آماده';
const SPICES = 'روغن و ادویه';
const SAUCES = 'سس و چاشنی';
const SNACKS = 'خوراکی';
const TOOLS = 'ابزار آشپزخانه';
const CLEANING = 'خانه و نظافت';
const PERSONAL = 'بهداشت و شخصی';
const HOME = 'خانه و زندگی';
export const FALLBACK_SECTION = 'مواد متفرقه';

// Ordered by how much each shelf matters for cooking. The UI draws a dashed
// line between food and everything else.
export const FOOD_SECTIONS = [MEAT, PRODUCE, DAIRY, STAPLES, READY, SPICES, SAUCES, SNACKS];
export const INVENTORY_SECTIONS = [...FOOD_SECTIONS, TOOLS, CLEANING, PERSONAL, HOME];
export const SHOP_GROUPS = INVENTORY_SECTIONS;

/** Sort position of a section. Unfamiliar titles go last. */
export function sectionRank(title) {
  const index = INVENTORY_SECTIONS.indexOf(title);
  return index < 0 ? INVENTORY_SECTIONS.length : index;
}

export function normalizeFa(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u200c/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function padded(text) {
  return ` ${normalizeFa(text)} `;
}

function hasPhrase(text, phrase) {
  const needle = normalizeFa(phrase);
  return !!needle && padded(text).includes(` ${needle} `);
}

function hasAny(text, phrases) {
  return phrases.some((phrase) => hasPhrase(text, phrase));
}

// Longest matching keyword wins. This handles overlaps such as
// «کره بادام زمینی» (spread) versus «کره» (dairy), and
// «فلفل دلمه» (produce) versus «فلفل سیاه» (spice shelf).
const RULES = [
  {
    section: PRODUCE,
    words: [
      'میوه', 'سیب', 'سیب زمینی', 'موز', 'پرتقال', 'نارنگی', 'لیمو', 'لیمو ترش',
      'کیوی', 'آناناس', 'توت', 'انگور', 'هلو', 'زردآلو', 'گیلاس', 'هندوانه',
      'طالبی', 'انبه', 'آووکادو', 'انار', 'خرمالو', 'گوجه', 'گوجه فرنگی',
      'خیار', 'کاهو', 'کاهو پیچ', 'کلم', 'گل کلم', 'بروکلی', 'هویج', 'بادمجان',
      'کدو', 'فلفل دلمه', 'فلفل دلمه ای', 'فلفل پوینتو', 'پیاز', 'پیازچه', 'سیر',
      'تره', 'جعفری', 'گشنیز', 'شوید', 'نعنا', 'ریحان', 'سبزی', 'قارچ', 'چغندر',
      'شلغم', 'کرفس', 'ذرت تازه', 'نخود سبز', 'لوبیا سبز', 'نخودفرنگی', 'اسفناج', 'زنجبیل',
    ],
  },
  {
    section: DAIRY,
    words: [
      'شیر', 'شیر کامل', 'شیر کم چرب', 'شیر بادام', 'شیر سویا', 'شیر جو دوسر',
      'ماست', 'ماست یونانی', 'ماست چکیده', 'پنیر', 'پنیر خامه ای', 'پنیر تازه',
      'کره', 'کره گیاهی', 'خامه', 'خامه ترش', 'تخم مرغ', 'دوغ', 'کفیر',
      'موزارلا', 'پارمسان', 'پارمزان', 'گرویر', 'فروماژ', 'لبنیات',
    ],
  },
  {
    section: MEAT,
    words: [
      'گوشت', 'گوشت چرخ کرده', 'گوشت قلقلی', 'مرغ', 'سینه مرغ', 'ران مرغ',
      'بال مرغ', 'ماهی', 'ماهی دودی', 'سالمون', 'سوسیس', 'کالباس', 'مرگز',
      'همبرگر', 'بوقلمون', 'میگو', 'توفو', 'تمپه', 'استیک', 'راسته', 'ماهیچه',
      'دنده', 'جوجه',
    ],
  },
  {
    section: STAPLES,
    words: [
      'برنج', 'پاستا', 'ماکارونی', 'اسپاگتی', 'پنه', 'فوزیلی', 'لازانیا',
      'نودل', 'آرد', 'جو', 'جو دوسر', 'بلغور', 'کینوا', 'کوسکوس', 'نان',
      'نان تست', 'باگت', 'لپه', 'نخود', 'عدس', 'لوبیا', 'کنجد', 'سرال',
      'کورن فلکس', 'غلات', 'اوتمیل',
    ],
  },
  {
    section: SNACKS,
    words: [
      'بیسکویت', 'کراکر', 'چیپس', 'اسنک', 'شکلات', 'کیک', 'کلوچه', 'کوکی',
      'مافین', 'پاستیل', 'آجیل', 'بادام', 'بادام زمینی', 'بادام هندی', 'گردو',
      'پسته', 'فندق', 'کشمش', 'خرما', 'انجیر خشک', 'توت خشک', 'انبه خشک',
      'شیرینی', 'بستنی', 'آبمیوه', 'آب پرتقال', 'آب سیب', 'نوشابه', 'چای', 'قهوه',
    ],
  },
  {
    section: READY,
    words: [
      'تن ماهی', 'پوره گوجه', 'پوره گوجه فرنگی', 'پاساتا', 'ذرت', 'شیر نارگیل',
      'نیوکی', 'اسپاتزلی', 'تورتلینی', 'gnocchi', 'spatzli', 'tortellini',
      'پیتزا', 'فلافل', 'ناگت', 'سوپ',
    ],
  },
  {
    section: SPICES,
    words: [
      'روغن', 'روغن زیتون', 'روغن کنجد', 'روغن آفتابگردان', 'شکر', 'نمک',
      'ادویه', 'ادویه مرغی', 'زعفران', 'زرشک', 'فلفل سیاه', 'فلفل قرمز',
      'زردچوبه', 'دارچین', 'آویشن', 'پودر آویشن', 'پودر سیر', 'پودر غوره',
      'تخم گشنیز', 'زیره', 'هل', 'میخک', 'جوز', 'رازیانه', 'سماق', 'لیمو عمانی',
      'سبزی خشک', 'سبزی معطر',
    ],
  },
  {
    section: SAUCES,
    words: [
      'رب', 'رب گوجه', 'رب گوجه فرنگی', 'رب انار', 'سس', 'سس گوجه',
      'سس گوجه فرنگی', 'سس کچاپ', 'کچاپ', 'مایونز', 'خردل', 'سرکه', 'آب لیمو',
      'آبغوره', 'زیتون', 'خیارشور', 'پیازترشی', 'پیاز ترشی', 'پیاز کوچک ترشی',
      'ترشی', 'عسل', 'مربا', 'کره بادام زمینی',
    ],
  },
  {
    section: CLEANING,
    words: [
      'شوینده', 'مایع ظرفشویی', 'مایع لباسشویی', 'پودر لباسشویی',
      'سفیدکننده', 'واکس', 'اسپری تمیزکننده', 'تمیزکننده', 'دستمال کاغذی',
      'دستمال سفره', 'اسکاچ', 'کیسه زباله', 'برس', 'جارو', 'سطل', 'طشت',
      'کاغذ روغنی', 'فویل', 'سلفون', 'کیسه فریزر', 'دستکش', 'مایع دستشویی',
      'کلر', 'جرم گیر', 'خوشبوکننده', 'بوی خوش',
    ],
  },
  {
    section: TOOLS,
    words: [
      'ابزار', 'قابلمه', 'ماهیتابه', 'ظرف', 'جعبه نگهدارنده', 'چاقو', 'تخته',
      'اسپچولا', 'پلوپز', 'کتری', 'سینک', 'آشپال', 'قاشق', 'چنگال', 'کارد',
      'لیوان', 'بشقاب', 'کاسه', 'سیخ', 'ورق', 'دستکش فر', 'ترازو', 'همزن',
      'غذاساز', 'مخلوط کن', 'آون', 'مایکروویو', 'ظرف یکبار مصرف',
    ],
  },
  {
    section: PERSONAL,
    words: [
      'شخصی', 'لباس', 'شلوار', 'پیراهن', 'کفش', 'جوراب', 'شامپو', 'دئودورانت',
      'خمیر دندان', 'مسواک', 'صابون', 'ژل دوش', 'کرم', 'تیغ', 'پوشک',
      'دستمال مرطوب', 'عطر', 'ادکلن', 'آرایشی', 'لوازم بهداشتی', 'حوله',
      'روسری', 'مانتو',
    ],
  },
  {
    section: HOME,
    words: [
      'دفتر', 'مقوا', 'آبرنگ', 'لوازم تحریر', 'ملحفه', 'بالشت', 'پتو', 'کاور',
    ],
  },
];

// A canned vegetable is still a can.
const CANNED_WORDS = ['کنسرو', 'قوطی', 'کمپوت', 'نیمه آماده'];

export function inferInventorySection(text) {
  const hay = normalizeFa(text);
  if (!hay) return null;
  if (hasAny(hay, CANNED_WORDS)) return READY;
  let best = null;
  for (const { section, words } of RULES) {
    for (const word of words) {
      if (!hasPhrase(hay, word)) continue;
      const score = normalizeFa(word).length;
      if (!best || score > best.score) best = { section, score };
    }
  }
  return best ? best.section : null;
}

// The shopping list uses the same shelves as the pantry.
export const classifyShopGroup = inferInventorySection;

// Titles used before the shelves were reorganised. They still appear in saved
// state, learned choices and receipt JSON.
const RENAMED = new Map([
  ['میوه‌ها و صیفی‌جات', PRODUCE],
  ['گوشت و پروتئین', MEAT],
  ['روغن‌ها', SPICES],
  ['ادویه‌ها', SPICES],
  ['شخصی', PERSONAL],
]);
const FROZEN = 'مواد فریزری';
const DRY = ['خشکبار، تنقلات و غلات', 'خشکبار و غلات'];
const JARS = ['کنسرو، سس و چاشنی‌ها', 'کنسرو، سس و روغن'];
export const LEGACY_SECTIONS = [...RENAMED.keys(), FROZEN, ...DRY, ...JARS];

/** Current title for a section, splitting the old mixed shelves by item name. */
export function currentSection(title, name = '') {
  if (RENAMED.has(title)) return RENAMED.get(title);
  if (!LEGACY_SECTIONS.includes(title)) return title;
  const inferred = inferInventorySection(name);
  if (title === FROZEN) return FOOD_SECTIONS.includes(inferred) ? inferred : READY;
  if (DRY.includes(title)) {
    if (inferred === PRODUCE) return SNACKS;
    return FOOD_SECTIONS.includes(inferred) ? inferred : STAPLES;
  }
  if (inferred === STAPLES || inferred === PRODUCE) return READY;
  return FOOD_SECTIONS.includes(inferred) ? inferred : SAUCES;
}

const PRODUCE_ESSENTIAL = [
  'سیب زمینی', 'پیاز', 'سیر', 'گوجه', 'خیار', 'کاهو', 'سبزی', 'جعفری',
  'گشنیز', 'شوید', 'نعنا', 'ریحان', 'تره', 'هویج', 'قارچ', 'فلفل دلمه',
  'کدو', 'بادمجان',
];

const DRY_ESSENTIAL = [
  'نان', 'برنج', 'پاستا', 'ماکارونی', 'اسپاگتی', 'پنه', 'فوزیلی', 'لازانیا',
  'نودل', 'آرد', 'جو', 'بلغور', 'کینوا', 'لپه', 'نخود', 'عدس', 'لوبیا',
  'کنجد',
];

const SAUCE_ESSENTIAL = [
  'رب', 'رب گوجه', 'تن ماهی', 'روغن', 'نمک', 'فلفل سیاه', 'زردچوبه',
  'دارچین', 'آویشن', 'پودر سیر', 'پودر غوره', 'تخم گشنیز', 'زعفران',
  'سرکه', 'آب لیمو', 'لیمو عمانی', 'سس گوجه',
];

const HOME_ESSENTIAL = [
  'دستمال کاغذی', 'کیسه زباله', 'اسکاچ', 'مایع ظرفشویی',
  'مایع لباسشویی', 'پودر لباسشویی', 'صابون', 'شوینده', 'سفیدکننده',
];

const ESSENTIAL_WORDS = [
  'شیر', 'ماست', 'تخم مرغ', 'کره', 'پنیر', 'خامه', 'دوغ', 'کفیر',
  'موزارلا', 'پارمسان', 'پارمزان', 'گرویر', 'نان', 'برنج', 'پاستا', 'ماکارونی',
  'اسپاگتی', 'پنه', 'فوزیلی', 'لازانیا', 'نودل', 'آرد', 'جو', 'بلغور',
  'کینوا', 'گوشت', 'مرغ', 'ماهی', 'سالمون', 'سوسیس', 'مرگز', 'همبرگر',
  'بوقلمون', 'میگو', 'توفو', 'روغن', 'رب', 'تن ماهی', 'لپه', 'نخود',
  'عدس', 'لوبیا', 'سیب زمینی', 'پیاز', 'سیر', 'گوجه', 'خیار', 'کاهو',
  'سبزی', 'جعفری', 'گشنیز', 'شوید', 'نعنا', 'ریحان', 'تره', 'هویج',
  'قارچ', 'فلفل دلمه', 'کدو', 'بادمجان', 'کرفس', 'بروکلی', 'گل کلم',
  'دستمال کاغذی', 'کیسه زباله', 'اسکاچ', 'مایع ظرفشویی',
  'مایع لباسشویی', 'صابون',
];

const NON_ESSENTIAL_WORDS = [
  'کره بادام زمینی', 'شیرینی', 'بستنی', 'چیپس', 'شکلات', 'کیک', 'کلوچه',
  'آناناس', 'موز', 'توت', 'انگور', 'هلو', 'زردآلو', 'گیلاس', 'هندوانه',
  'طالبی', 'انبه', 'آووکادو', 'انار', 'خرمالو', 'پرتقال', 'نارنگی',
  'لیمو ترش', 'کیوی', 'خیارشور', 'پیازترشی', 'ترشی', 'کچاپ', 'مایونز',
  'سس', 'پستو', 'زیتون', 'آجیل', 'پسته', 'بادام', 'گردو', 'فندق',
  'کشمش', 'خرما',
];

/**
 * Decide whether a finished item deserves a place near the top of the
 * finished list. The full archive still keeps every finished item.
 */
export function isEssentialItem(name, section = '') {
  const n = normalizeFa(name);
  if (!n || hasAny(n, NON_ESSENTIAL_WORDS)) return false;
  const shelf = currentSection(section, name);
  if ([TOOLS, PERSONAL, HOME].includes(shelf)) return false;
  if (shelf === PRODUCE) return hasAny(n, PRODUCE_ESSENTIAL);
  if (shelf === STAPLES) return hasAny(n, DRY_ESSENTIAL);
  if (shelf === SAUCES || shelf === READY) return hasAny(n, SAUCE_ESSENTIAL);
  if (shelf === CLEANING) return hasAny(n, HOME_ESSENTIAL);
  return hasAny(n, ESSENTIAL_WORDS);
}
