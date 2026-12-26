import { identifyProduct } from '../catalogue/items.mjs';
import { englishNames } from '../catalogue/names.mjs';

export type Language = 'fa' | 'en';
export type LanguageSettings = { ui: Language; items: Language | 'auto'; pictures: boolean };
const key = 'kitchen.language.v1';
function readSettings(): LanguageSettings {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      ui: data.ui === 'en' ? 'en' : 'fa',
      items: data.items === 'en' || data.items === 'fa' ? data.items : 'auto',
      pictures: data.pictures !== false,
    };
  } catch { return { ui: 'fa', items: 'auto', pictures: true }; }
}
export const settings = readSettings();
export const isEnglish = settings.ui === 'en';
export const itemLanguage = settings.items === 'auto' ? settings.ui : settings.items;
export const locale = isEnglish ? 'en-GB' : 'fa-IR';
export function t(fa: string, en: string) { return isEnglish ? en : fa; }
export function saveSettings(next: LanguageSettings) {
  localStorage.setItem(key, JSON.stringify(next));
  location.reload();
}
if (typeof document !== 'undefined') {
  document.documentElement.lang = settings.ui;
  document.documentElement.dir = isEnglish ? 'ltr' : 'rtl';
}
const labels = new Map(Object.entries({
  'میوه‌ها و صیفی‌جات': 'Fruit and vegetables', 'میوه و سبزیجات': 'Fruit and vegetables',
  'نان، برنج و پاستا': 'Bread, rice and pasta', 'کنسرو و نیمه‌آماده': 'Cans and semi-ready food',
  'روغن و ادویه': 'Oils and spices', 'سس و چاشنی': 'Sauces and condiments', 'خوراکی': 'Snacks',
  'لبنیات و تخم‌مرغ': 'Dairy and eggs', 'گوشت و پروتئین': 'Meat and protein', 'خشکبار و غلات': 'Nuts and grains',
  'کنسرو، سس و روغن': 'Cans, sauces and oils', 'خانه و نظافت': 'Household and cleaning', 'ابزار آشپزخانه': 'Kitchen tools',
  'شخصی': 'Personal care', 'مواد فریزری': 'Freezer', 'خشکبار، تنقلات و غلات': 'Nuts, snacks and grains',
  'کنسرو، سس و چاشنی‌ها': 'Cans, sauces and condiments', 'روغن‌ها': 'Oils', 'ادویه‌ها': 'Spices',
  'بهداشت و شخصی': 'Personal care', 'خانه و زندگی': 'Home', 'مواد متفرقه': 'Other items', 'متفرقه': 'Other',
  'بدون دسته': 'Uncategorised', 'نامشخص': 'Unspecified', 'نامعلوم': 'Unknown', 'خانه — غیرمصرفی': 'Home goods',
  'خوراک': 'Food', 'گوشت، مرغ و ماهی': 'Meat, poultry and fish', 'بهداشت': 'Hygiene',
  'خانه — مصرفی': 'Household supplies', 'برگشتی': 'Refunds', 'چلسمه': 'Snacks', 'خرید': 'Purchase',
  'تمام شد': 'Finished', 'لیست خرید': 'Shopping list', 'از موجودی — در حال اتمام': 'Running low',
  'میگروس': 'Migros', 'کوپ': 'Coop', 'لیدل': 'Lidl', 'دنر': 'Denner', 'آلدی': 'ALDI', 'اتوس': "OTTO’S",
  'اکشن': 'Action', 'دوزنباخ': 'Dosenbach', 'مولر': 'Müller', 'مانور': 'Manor',
  'مصرف': 'Use by', 'انقضا': 'Expiry', 'بازشده': 'Opened', 'مقدار': 'Quantity', 'برند': 'Brand', 'جزئیات': 'Details',
  'قیمت': 'Price', 'تاریخ': 'Date', 'تاریخ خرید': 'Purchase date', 'نام عمومی': 'Product name', 'مشخصات': 'Details',
  'نام قلم': 'Name', 'فروشگاه': 'Store', 'شناسهٔ رسید': 'Receipt ID', 'قلم خرید': 'Item', 'دسته': 'Category',
  'دستهٔ هزینه': 'Expense category', 'موجودی': 'Pantry', 'تاریخ مصرف': 'Use-by date', 'یادداشت': 'Note',
}));
export function label(value: string): string {
  if (!isEnglish) return value;
  return labels.get(value) ?? englishNames.get(value) ?? value;
}
export function productLabel(value: string, language: Language = itemLanguage): string {
  if (!value) return value;
  const { name } = identifyProduct(value);
  const en = englishNames.get(name);
  return en ? language === 'en' ? en : name : value;
}
const errors = new Map(Object.entries({
  'مبلغ خرید باید عدد باشد.': 'Enter a numeric CHF amount.',
  'مبلغ خرید حداکثر دو رقم اعشار دارد.': 'Enter a CHF amount with up to two decimal places.',
  'مبلغ از محدودهٔ مجاز خارج است.': 'Amount outside the allowed range.',
  'مبلغ اعشاری با مبلغ به سنت یکسان نیست.': 'The amount in CHF does not match the amount in cents.',
  'نام قلم باید دست‌کم یک حرف یا رقم داشته باشد.': 'Enter at least one letter or digit for the name.',
  'برای تخفیف یا برگشت وجه، مقدار pantry باید false باشد.': 'Set pantry to false for refunds and discounts.',
  'برای بررسی مجموع فیش، قیمت همهٔ اقلام را وارد کنید.': 'Every line needs a price to verify the receipt total.',
  'شناسهٔ یک رسید در این مجموعه تکراری است.': 'Two receipts in this batch have the same ID.',
  'حجم این فیش از ۱۶ کیلوبایت بیشتر است. آن را در چند بخش وارد کنید.': 'Split this receipt into parts under 16 KiB.',
  'شناسهٔ این رسید قبلاً با اطلاعات دیگری ثبت شده است.': 'This receipt ID was already used with different contents.',
  'دستهٔ انتخاب‌شده در دسترس نیست.': 'Choose an available category.',
  'این ویژگی قابل ویرایش نیست.': 'This field is read-only.',
  'تاریخ را به صورت یک تاریخ میلادی معتبر وارد کنید.': 'Enter a valid Gregorian date.',
  'تاریخ خرید را به صورت یک تاریخ میلادی معتبر وارد کنید.': 'Enter a valid purchase date.',
  'ماه را به صورت یک ماه میلادی معتبر وارد کنید.': 'Choose a valid month between 1700 and 2199.',
  'متن فیش طولانی است. بخش‌های اضافی را حذف کنید یا فیش را در چند بخش بررسی کنید.': 'Split the receipt into smaller parts or shorten the text.',
  'متن خوانده‌شدهٔ فیش را وارد کنید.': 'Paste the receipt text.',
  'متن قابل‌خواندن فیش کافی نیست.': 'There is too little readable receipt text.',
  'تعداد یا طول سطرهای فیش بیش از حد است. متن را کوتاه‌تر کنید.': 'Shorten the receipt text or split it into parts.',
  'بین ۱ تا ۲۵ قلم قابل‌خواندن لازم است. متن فیش را بررسی کنید.': 'Include between 1 and 25 readable items.',
  'دستور پیدا نشد.': 'Recipe not found.', 'قلم پیدا نشد.': 'Item not found.', 'تراکنش پیدا نشد.': 'Transaction not found.',
  'هم‌زمان آشپزخانه تغییر کرد. لطفاً دوباره تلاش کنید.': 'The kitchen changed during this update. Try again.',
  'اندازهٔ درخواست بیش از حد مجاز است.': 'This request is too large.',
}));
const latin = (s: string) => s.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) & 15));
export function message(value: string): string {
  if (!isEnglish || !/[آ-ی]/.test(value)) return value;
  const prefix = /^(قلم|فیش) ([۰-۹]+)، (.+)$/u.exec(value);
  if (prefix) return (prefix[1] === 'قلم' ? 'Item ' : 'Receipt ') + latin(prefix[2]) + ' — ' + message(prefix[3]);
  const total = /^جمع اقلام ([\d.-]+) فرانک است. مجموع فیش ([\d.-]+)/.exec(value);
  if (total) return 'Items add up to CHF ' + total[1] + ' but the receipt total is CHF ' + total[2] + '.';
  const key = /«([^»]*)»/.exec(value)?.[1];
  if (key) {
    if (value.includes('شناخته نمی‌شود')) return 'Unknown key “' + key + '”.';
    if (value.includes('دوبار')) return 'Duplicate key “' + key + '”.';
    const limit = value.match(/حداکثر (\d+)/)?.[1];
    return 'Check the field “' + label(key) + '”' + (limit ? ' (text up to ' + limit + ' characters).' : '.');
  }
  if (value.startsWith('هر خرید باید')) return 'Include between 1 and 25 items per receipt.';
  if (value.startsWith('در هر بار ورود')) return 'Include between 1 and 25 receipts per import.';
  return errors.get(value) ?? 'Check your entries and try again.';
}
