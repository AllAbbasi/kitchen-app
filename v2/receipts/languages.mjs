export const defaultReceiptLanguage = 'fa';

export const receiptLanguages = {
  fa: { label: 'فارسی', name: 'Persian (Farsi)' },
  en: { label: 'English', name: 'English' },
  fr: { label: 'Français', name: 'French' },
  de: { label: 'Deutsch', name: 'German' },
  it: { label: 'Italiano', name: 'Italian' },
};

export function isReceiptLanguage(value) {
  return typeof value === 'string' && Object.hasOwn(receiptLanguages, value);
}

const receiptTerms = [
  [/\b(?:thon\s+(?:huile|en conserve)|th(?:on)?\s+a\s+l['’]eau salee)\b/i, {
    fa: 'تن ماهی', en: 'Canned tuna', fr: 'Thon en conserve', de: 'Thunfischkonserve', it: 'Tonno in scatola',
  }],
  [/\b(?:tomates sechees|getrocknete tomaten|pomodori secchi|sun[- ]dried tomatoes)\b/i, {
    fa: 'گوجه خشک', en: 'Sun-dried tomatoes', fr: 'Tomates séchées', de: 'Getrocknete Tomaten', it: 'Pomodori secchi',
  }],
  [/\bspatule\b/i, {
    fa: 'کفگیر', en: 'Spatula', fr: 'Spatule', de: 'Pfannenwender', it: 'Spatola',
  }],
  [/\bcacahuetes\b/i, {
    fa: 'بادام‌زمینی', en: 'Peanuts', fr: 'Cacahuètes', de: 'Erdnüsse', it: 'Arachidi',
  }],
  [/\bcolgate\s+zp\b/i, {
    fa: 'خمیردندان', en: 'Toothpaste', fr: 'Dentifrice', de: 'Zahnpasta', it: 'Dentifricio',
  }],
  [/\bepinards\b/i, {
    fa: 'اسفناج', en: 'Spinach', fr: 'Épinards', de: 'Spinat', it: 'Spinaci',
  }],
  [/\ble gruyere\b/i, {
    fa: 'پنیر گرویر', en: 'Gruyère cheese', fr: 'Gruyère', de: 'Gruyère', it: 'Groviera',
  }],
  [/\bmi[lj]ch\s+haute\b|^(?:lait(?!\s+de\b)|milch|milk|latte vaccino)\b/i, {
    fa: 'شیر', en: 'Milk', fr: 'Lait', de: 'Milch', it: 'Latte vaccino',
  }],
  [/\boeufs\b|(?:^|\W)œufs\b|^(?:eier|uova|eggs)\b/i, {
    fa: 'تخم‌مرغ', en: 'Eggs', fr: 'Œufs', de: 'Eier', it: 'Uova',
  }],
  [/\bmozzarella\b/i, {
    fa: 'موزارلا', en: 'Mozzarella', fr: 'Mozzarella', de: 'Mozzarella', it: 'Mozzarella',
  }],
  [/\bcottage\s+(?:c\b|cheese\b)/i, {
    fa: 'پنیر کاتیج', en: 'Cottage cheese', fr: 'Fromage cottage', de: 'Hüttenkäse', it: 'Fiocchi di latte',
  }],
  [/\bpain bis\b/i, {
    fa: 'نان تیره', en: 'Brown bread', fr: 'Pain bis', de: 'Halbweissbrot', it: 'Pane semibianco',
  }],
  [/\bpoivrons?\s+kapija\b/i, {
    fa: 'فلفل دلمه‌ای', en: 'Sweet peppers', fr: 'Poivrons', de: 'Paprika', it: 'Peperoni',
  }],
  [/\bolives\s+kala[mn]on\b/i, {
    fa: 'زیتون', en: 'Olives', fr: 'Olives', de: 'Oliven', it: 'Olive',
  }],
  [/\bbas[mn]ati\b/i, {
    fa: 'برنج', en: 'Basmati rice', fr: 'Riz basmati', de: 'Basmatireis', it: 'Riso basmati',
  }],
  [/\btoast\s+fonce\b/i, {
    fa: 'نان تست', en: 'Toast bread', fr: 'Pain de mie', de: 'Toastbrot', it: 'Pane da toast',
  }],
  [/^(?:kartoffeln?|potatoes|pommes? de terre|patate(?!\s+douce\b))\b/i, {
    fa: 'سیب‌زمینی', en: 'Potatoes', fr: 'Pommes de terre', de: 'Kartoffeln', it: 'Patate',
  }],
  [/^(?:pasta|pates|teigwaren)\b/i, {
    fa: 'پاستا', en: 'Pasta', fr: 'Pâtes', de: 'Teigwaren', it: 'Pasta',
  }],
  [/^(?:joghurt|yogh?urt|yogourt|yaourt)\b/i, {
    fa: 'ماست', en: 'Yogurt', fr: 'Yaourt', de: 'Joghurt', it: 'Yogurt',
  }],
  [/^(?:aubergines?|eggplants?|melanzane)\b/i, {
    fa: 'بادمجان', en: 'Eggplant', fr: 'Aubergine', de: 'Aubergine', it: 'Melanzane',
  }],
];

export function receiptNameHints(lines, language) {
  const names = new Map();
  for (const [index, line] of lines.entries()) {
    const wording = line.normalize('NFD').replace(/\p{M}/gu, '').replace(/^[a-f]\s+(?=\p{L})/iu, '');
    const matches = receiptTerms.filter(([pattern]) => pattern.test(wording));
    if (matches.length === 1) names.set(index + 1, matches[0][1][language]);
  }
  return names;
}
