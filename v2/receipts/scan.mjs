import { identifyProduct } from '../catalogue/items.mjs';
import { ApiError, badInput, object } from '../server/validation.mjs';
import { defaultReceiptLanguage, isReceiptLanguage, receiptNameHints } from './languages.mjs';
import { finalTotalLine, moneyFields, printedDate, receiptColumns, redactReceipt } from './text.mjs';

const maxTextBytes = 8_000;
const maxLines = 140;
const maxItems = 25;

export function receiptText(value) {
  if (typeof value !== 'string') throw badInput('متن خوانده‌شدهٔ فیش را وارد کنید.');
  if (new TextEncoder().encode(value).byteLength > maxTextBytes) {
    throw new ApiError(413, 'متن فیش طولانی است. بخش‌های اضافی را حذف کنید یا فیش را در چند بخش بررسی کنید.');
  }
  const lines = redactReceipt(value);
  if (lines.length < 2) throw badInput('متن قابل‌خواندن فیش کافی نیست.');
  if (lines.length > maxLines || lines.some(line => line.length > 300)) {
    throw badInput('تعداد یا طول سطرهای فیش بیش از حد است. متن را کوتاه‌تر کنید.');
  }
  return lines;
}

const merchants = [
  [/\bm[ií]gros\b|میگروس/iu, 'Migros'],
  [/\bdenner\b|دنر/iu, 'Denner'],
  [/\botto['’]?s\b/iu, "OTTO'S"],
  [/\blidl\b|لیدل/iu, 'Lidl'],
  [/\baldi\b|آلدی/iu, 'ALDI'],
  [/^coop\b|کوپ/iu, 'Coop'],
  [/\bmanor\b|مانور/iu, 'Manor'],
  [/\baction\b|اکشن/iu, 'Action'],
  [/\bm[uü]ller\b|مولر/iu, 'Müller'],
  [/\bdosenbach\b|دوزنباخ/iu, 'Dosenbach'],
];

const heading = /^(?:date\b|\d{1,2}[.,/]\s*\d{1,2}[.,/]\s*\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}\b|www\.|https?:|t[ée]l\.?\s*[:+\d]|\b(?:rue|avenue|via)\b|\d{4}\s+\p{L}|merci\b|danke\b|grazie\b|re[çc]u\s+du\s+client)/iu;
const summary = /^(?:[mabt]\s+)?(?:sous[ -]?total|sub[ -]?total|zwischensumme|totale\s+parziale|total(?:e)?\s+(?:en\b|eur\b|tva\b)|m\s*w\s*st\b|tva\b|iva\b|vat\b|net(?:to)?\b|brut(?:to)?\b|rendu\b|change\b|esp[eè]ces\b|cash\b|r[uü]ckgeld\b|zahlung\b|contanti\b|resto\b|cumulus\s+points?\b|points?\s+(?:cumulus|gagn[ée]s)\b)/iu;
const discount = /^(?:rabais|remise|rabatt|coupon|discount|sconto|gutschein|r[ée]duction)\b|^تخفیف(?:\s|$)/iu;
const adjustment = /^(?:pfand|consigne|deposit|arrondi|rundung|rounding|arrotondamento)\b/iu;
const priceSuffix = /^\s*(?:(?:chf|fr\.|فرانک)\s*)?(?:[a-f1*+]\s*)?$/iu;
const onlyCurrency = /^(?:chf|fr\.|فرانک)?\s*$/iu;
const unclearPrice = /(?<!\S)[-+−]?[\p{Nd}OIl?]+[.,٫:][\p{Nd}OIl?]{1,3}(?:\s+(?:chf|fr\.|فرانک))?(?:\s+[a-f1*+])?$/iu;
const measuredPrice = /(?:^|\s)(\d+(?:[.,]\d{1,3})?\s*(?:kg|g|ml|l)|\d{1,4})\s*[×x*@àa]\s*(?:chf\s*)?(?:(\d+[.,]\d{2})(?:\s*chf)?(?:\s*\/\s*(?:kg|g|ml|l))?)?$/iu;

function priceAtEnd(line) {
  const last = moneyFields(line).at(-1);
  if (!last || !priceSuffix.test(line.slice(last.end))) return null;
  const before = line.slice(0, last.index);
  // OCR can turn "10.50" into "1O0.50". Its numeric suffix alone is unsafe.
  if (/[\p{L}?]$/u.test(before) && !/(?:\bchf|فرانک)$/iu.test(before)) return null;
  return last;
}

function itemPrice(line) {
  const amount = priceAtEnd(line);
  if (amount) return amount;
  const unclear = unclearPrice.exec(line);
  return unclear && { index: unclear.index, cents: null };
}

function continuationPrice(line) {
  const amount = itemPrice(line);
  if (!amount) return null;
  const prefix = line.slice(0, amount.index).trimEnd();
  return onlyCurrency.test(prefix) || measuredPrice.exec(prefix)?.index === 0 ? amount : null;
}

function receiptTotal(line, next) {
  const fields = moneyFields(line);
  if (fields.length === 1) return priceAtEnd(line)?.cents ?? null;
  if (fields.length > 1 || unclearPrice.test(line)) return null;
  const price = priceAtEnd(next);
  return price && onlyCurrency.test(next.slice(0, price.index)) ? price.cents : null;
}

function describeItem(source, priceLine, price, { nameHint, hasQuantityColumn, language }) {
  const pricePrefix = priceLine.slice(0, price.index).trimEnd();
  const prefix = source === priceLine ? pricePrefix : source + (onlyCurrency.test(pricePrefix) ? '' : ' ' + pricePrefix);
  const weighed = measuredPrice.exec(prefix);
  let withoutPrices = prefix.slice(0, weighed?.index ?? prefix.length).trimEnd();
  if (source === priceLine) {
    // Keep decimal pack sizes such as 1.50 kg. Strip columns containing only prices.
    const earlierPrices = moneyFields(withoutPrices);
    for (const earlier of earlierPrices.reverse()) {
      if (earlier.end !== withoutPrices.length) break;
      withoutPrices = withoutPrices.slice(0, earlier.index).trimEnd();
    }
    if (hasQuantityColumn) {
      withoutPrices = withoutPrices.split(/\t(?=\s*[\dTIl]+[:.,]\d{2}\s*$)/iu, 1)[0];
    }
  }
  const amount = withoutPrices.replace(/^\s*[a-f]\s+(?=\p{L})/iu, '').replace(/\s+(?:CHF|fr\.|فرانک)\s*$/iu, '').trim();
  const count = hasQuantityColumn ? /\s+(\d{1,6})\s*$/u.exec(amount) : null;
  const label = (count ? amount.slice(0, count.index) : amount).replace(/\s+/gu, ' ').trim();
  if (!/\p{L}{2}/u.test(label) || onlyCurrency.test(label) || /^bar$/iu.test(label) ||
      heading.test(label) || summary.test(label) || receiptColumns.test(label)) return null;

  const isDiscount = discount.test(label);
  const missingLineTotal = weighed && !weighed[2];
  const kind = isDiscount || adjustment.test(label) || price.cents < 0 ? 'adjustment' : 'item';
  // The pantry catalogue canonicalizes names to Persian. Keep the printed wording for
  // other languages when the local dictionary has no matching translation.
  const product = kind === 'item' && language === 'fa' ? identifyProduct(label) : { name: label, details: '' };
  const name = nameHint && kind === 'item' ? nameHint : product.name;
  return {
    name: name.slice(0, 200),
    details: label === name ? product.details : label,
    quantity: weighed?.[1] ?? count?.[1] ?? '',
    amountCents: missingLineTotal || (isDiscount && price.cents > 0) ? null : price.cents,
    kind,
    source: source === priceLine ? source : `${source}  ·  ${priceLine}`,
  };
}

export function extractReceipt(payload) {
  const input = object(payload, 'درخواست');
  const language = input.language === undefined ? defaultReceiptLanguage : input.language;
  if (!isReceiptLanguage(language)) throw badInput('زبان پیش‌نویس را از گزینه‌های موجود انتخاب کنید.');
  const lines = receiptText(input.text);
  const names = receiptNameHints(lines, language);
  const merchantLine = lines.slice(0, 6).find(line => !priceAtEnd(line) && merchants.some(([rule]) => rule.test(line)));
  const merchant = merchantLine && merchants.find(([rule]) => rule.test(merchantLine));
  const items = [];
  let totalCents = null;
  let hasQuantityColumn = false;
  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1] ?? '';
    if (finalTotalLine(line)) {
      totalCents = receiptTotal(line, next);
      break;
    }
    if (receiptColumns.test(line)) {
      hasQuantityColumn = /\b(?:quant|menge|quantit)/iu.test(line);
      continue;
    }
    if (heading.test(line) || summary.test(line)) continue;

    // A price on its own line belongs to the preceding label. Never bill it as a second item.
    const amount = itemPrice(line);
    if (amount && onlyCurrency.test(line.slice(0, amount.index))) continue;
    if (!amount && line === merchantLine && !names.has(index + 1)) continue;
    const price = amount ?? continuationPrice(next);
    if (!price) continue;
    const entry = describeItem(line, amount ? line : next, price, {
      nameHint: names.get(index + 1), hasQuantityColumn: hasQuantityColumn && Boolean(amount), language,
    });
    if (entry) items.push(entry);
  }
  if (!items.length || items.length > maxItems) {
    throw new ApiError(422, 'بین ۱ تا ۲۵ قلم قابل‌خواندن لازم است. متن فیش را بررسی کنید.');
  }
  return { date: printedDate(lines.join('\n')), store: merchant?.[1] ?? '', totalCents, items };
}
