import { isEnglish, label, locale, t } from './language';

const storeNames: Record<string, string> = {
  Migros: 'میگروس', Lidl: 'لیدل', Denner: 'دنر', Coop: 'کوپ', ALDI: 'آلدی', "OTTO'S": 'اتوز', Action: 'اکشن',
  'Müller': 'مولر', Manor: 'مانور', Decathlon: 'دکتلون', Dosenbach: 'دوزنباخ',
};

/** Price reports use one Latin name per shop. */
export function storeLabel(store: string) {
  return isEnglish ? label(store) : storeNames[store] ?? store;
}

const chf = new Intl.NumberFormat(locale, { style: 'currency', currency: 'CHF' });
const digits = '۰۱۲۳۴۵۶۷۸۹';

function normalizeDigits(value: string) {
  return value.replace(/[۰-۹]/g, digit => String(digits.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660));
}

export function formatChf(cents: number) {
  return chf.format(cents / 100);
}

export function chfInput(cents: number | null | undefined) {
  return cents == null ? '' : (cents / 100).toFixed(2);
}

export function parseChf(value: string | number, allowNegative = false) {
  const price = normalizeDigits(String(value).trim()).replace(/[٫,]/g, '.').replace(/−/g, '-');
  const match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(price);
  if (!match) throw new Error('مبلغ را به فرانک و با حداکثر دو رقم اعشار وارد کنید.');
  const [, sign, units, fraction = ''] = match;
  const cents = Number(units) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 100000000 || (!allowNegative && sign === '-')) {
    throw new Error(t('مبلغ از محدودهٔ مجاز خارج است.', 'Amount outside the allowed range.'));
  }
  return sign === '-' && cents ? -cents : cents;
}

export function isoDateInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1700) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
}

export function searchItemText(value: string) {
  return normalizeDigits(value.normalize('NFKC').toLocaleLowerCase('fa'))
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function combineItemDetails(...values: Array<string | null | undefined>) {
  const details: string[] = [];
  const normalized: string[] = [];
  for (const value of values) {
    const text = value?.trim();
    if (!text) continue;
    const key = searchItemText(text);
    if (!key || normalized.some(existing => ` ${existing} `.includes(` ${key} `))) continue;
    details.push(text);
    normalized.push(key);
  }
  return details.join(' · ');
}
