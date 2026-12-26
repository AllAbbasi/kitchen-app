export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badInput = (message) => new ApiError(400, message);

export function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badInput(`«${label}» باید یک شیء باشد.`);
  }
  return value;
}

export function text(value, label, { optional = false, limit = 200 } = {}) {
  if (value == null && optional) return '';
  if (typeof value !== 'string' || value.trim().length > limit) {
    throw badInput(`«${label}» باید متن و حداکثر ${limit} نویسه باشد.`);
  }
  if (!value.trim() && !optional) throw badInput(`«${label}» را وارد کنید.`);
  return value.trim();
}

export function flag(value, label, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw badInput(`«${label}» باید درست یا نادرست باشد.`);
  return value;
}

export function ref(body, key) {
  if (body.id !== undefined) {
    if (!Number.isSafeInteger(body.id) || body.id < 1) throw badInput('شناسهٔ قلم نامعتبر است.');
    return { id: body.id };
  }
  return text(body[key], 'نام قلم');
}

export function category(value, values) {
  const result = text(value, 'دسته', { optional: true });
  if (result && !values.includes(result)) throw badInput('دستهٔ انتخاب‌شده در دسترس نیست.');
  return result;
}

export function inventoryProperty(key, value) {
  const prop = text(key, 'ویژگی', { limit: 80 });
  if (['__proto__', 'constructor', 'prototype', 'در حال اتمام', 'stockedOn'].includes(prop)) {
    throw badInput('این ویژگی قابل ویرایش نیست.');
  }
  const result = text(value, prop, { optional: true, limit: 1200 });
  if (result && ['مصرف', 'انقضا', 'بازشده'].includes(prop)) {
    const date = new Date(`${result}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== result) {
      throw badInput('تاریخ را به صورت یک تاریخ میلادی معتبر وارد کنید.');
    }
  }
  return [prop, result];
}

export function props(value) {
  if (value === undefined) return {};
  const fields = Object.entries(object(value, 'ویژگی‌ها'));
  if (fields.length > 15) throw badInput('حداکثر ۱۵ ویژگی را وارد کنید.');
  return Object.fromEntries(fields.map(([key, val]) => inventoryProperty(key, val)));
}

export function storeNames(value) {
  if (!Array.isArray(value) || value.length > 8) throw badInput('حداکثر ۸ فروشگاه را انتخاب کنید.');
  return [...new Set(value.map(store => text(store, 'فروشگاه', { limit: 60 })))];
}
