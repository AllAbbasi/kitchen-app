// Jalali <-> Gregorian helpers. Dates are stored in the vault as "۱۴۰۵/۰۷/۲۸".
const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

const div = (a, b) => ~~(a / b);

function jalCal(jy, withoutLeap) {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jump = 0;
  let jm = 0;
  if (jy < jp || jy >= BREAKS[bl - 1]) throw new Error('Invalid Jalaali year ' + jy);
  for (let i = 1; i < bl; i += 1) {
    jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(jump % 33, 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div((n % 33) + 3, 4);
  if (jump % 33 === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (!withoutLeap) {
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    let leap = (((n + 1) % 33) - 1) % 4;
    if (leap === -1) leap = 4;
    return { leap, gy, march };
  }
  return { gy, march };
}

function g2d(gy, gm, gd) {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * ((gm + 9) % 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn) {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(j % 1461, 4) * 5 + 308;
  const gd = div(i % 153, 5) + 1;
  const gm = (div(i, 153) % 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function d2j(jdn) {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy, false);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  if (k >= 0) {
    if (k <= 185) return { jy, jm: 1 + div(k, 31), jd: (k % 31) + 1 };
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: (k % 30) + 1 };
}

export function j2d(jy, jm, jd) {
  const r = jalCal(jy, true);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function toLatinDigits(s) {
  return String(s).replace(/[۰-۹]/g, (c) => String(FA_DIGITS.indexOf(c))).replace(/[٠-٩]/g, (c) => String(Number(c)));
}

export function toFaDigits(s) {
  return String(s).replace(/[0-9]/g, (c) => FA_DIGITS[Number(c)]);
}

/** Parse "۱۴۰۵/۰۷/۲۸" or "1405/7/28" or "1405-07-28" into a day number. */
export function parseJalali(str) {
  if (!str) return null;
  const m = toLatinDigits(str).match(/(\d{4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})/);
  if (!m) return null;
  try {
    return j2d(Number(m[1]), Number(m[2]), Number(m[3]));
  } catch {
    return null;
  }
}

export function formatJalali(dayNumber) {
  const { jy, jm, jd } = d2j(dayNumber);
  return toFaDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`);
}

/** Today in Jalali, e.g. ۱۴۰۵/۰۷/۲۸ (legacy; the vault now uses Gregorian). */
export function todayJalali() {
  const now = new Date();
  return formatJalali(g2d(now.getFullYear(), now.getMonth() + 1, now.getDate()));
}

/** Today in Gregorian ISO, e.g. 2026-10-24 */
export function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Parse "2026-10-24" or "2026/10/24" into a day number. Returns null for Jalali years. */
export function parseGregorian(str) {
  if (!str) return null;
  const m = toLatinDigits(str).match(/(\d{4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})/);
  if (!m) return null;
  const y = Number(m[1]);
  if (y < 1700) return null;
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return g2d(y, mo, d);
}

/** Accepts both Gregorian (2026-10-24) and legacy Jalali (۱۴۰۵/۰۷/۲۸) dates. */
export function parseDate(str) {
  return parseGregorian(str) ?? parseJalali(str);
}

export function formatGregorian(dayNumber) {
  const { gy, gm, gd } = d2g(dayNumber);
  return `${gy}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

export function daysBetween(fromStr, toStr = todayISO()) {
  const a = parseDate(fromStr);
  const b = parseDate(toStr);
  if (a === null || b === null) return null;
  return b - a;
}

export const GREGORIAN_MONTHS = [
  'ژانویه', 'فوریه', 'مارس', 'آوریل', 'مه', 'ژوئن',
  'ژوئیه', 'اوت', 'سپتامبر', 'اکتبر', 'نوامبر', 'دسامبر',
];

/** "۲۴ اکتبر ۲۰۲۶" for a day number. */
export function longDateFa(dayNumber) {
  const { gy, gm, gd } = d2g(dayNumber);
  return `${toFaDigits(gd)} ${GREGORIAN_MONTHS[gm - 1]} ${toFaDigits(gy)}`;
}

/** "اکتبر ۲۰۲۶" */
export function monthTitleFa(dayNumber) {
  const { gy, gm } = d2g(dayNumber);
  return `${GREGORIAN_MONTHS[gm - 1]} ${toFaDigits(gy)}`;
}

export const WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

/** Persian weekday for a Jalaali day number. */
export function weekdayFa(dayNumber) {
  const { gy, gm, gd } = d2g(dayNumber);
  const js = new Date(gy, gm - 1, gd).getDay(); // 0 = Sunday
  const map = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه'];
  return map[js];
}

export const MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

export function monthNameOf(jalaliStr) {
  const d = parseJalali(jalaliStr);
  if (d === null) return null;
  return MONTHS[d2j(d).jm - 1];
}
