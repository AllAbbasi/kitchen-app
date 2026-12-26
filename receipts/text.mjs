const totalLabel = /^(?:\W*|chf\s+)(?:t[o0a]t[a4][li1!]e?(?:\s+(?:[aà] payer|da pagare|complessivo|due|ttc))?|[aà] payer|montant [aà] payer|zu zahlen|zu bezahlen|endbetrag|gesamt(?:betrag|summe)?|summe|importo da pagare|amount due|grand total)(?=\W|$)|^جمع\s*(?:کل|نهایی)/iu;
const otherTotal = /\b(?:sub[ -]*total|sous[ -]*total|zwischensumme|parziale|tva|mwst|vat|iva|eur|eft|rabais|remise)\b/iu;
const discountSummary = /(?<!\p{L})(?:[ée]conomis\w*|rabais|remise|rabatt)\b.*\btotal\b|\btotal\s+(?:des\s+)?(?:[ée]conomi\w*|rabais|remises)\b|^vous\b.{0,80}\bau\s+total\b/iu;
const savings = /^(?:vous\s+[ée]conomisez|sie\s+(?:sparen|haben\b.*gespart)|ihre?\s+(?:ersparnis|vorteil)|gesamtrabatt|risparmio\s+totale|hai\s+risparmiato|totale\s+sconti|total\s+savings|you\s+saved)\b/iu;
const payment = /\b(?:master\s*card|credit\s*cards?|visa|maestro|twint|d[eé]bit|carte\s+bancaire|kartenzahlung|total\s*[-–]?\s*eft|transaction|autorisation|authori[zs]ation)\b/iu;
const footer = /\b(?:tva|mwst|vat|che-\d{3}|karte\s*n?\s*(?:nummer|nr)|card\s*(?:number|no\.?|ending)|carte\s*(?:n°|num[eé]ro))\b|\*{3,}|[xX•]{2,}[\d*xX•SIl ]{3,}/iu;
const datePattern = /(?<!\d)(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[.,/]\s*(\d{1,2})[.,/]\s*(\d{4}))(?!\d)/g;
export const receiptColumns = /^(?:[mabt]\s+)?(?:d[ée]signation|description|bezeichnung|descrizione|artikel|art\.?\s+).*\b(?:quant\.?|menge|preis|prix|prezzo|montant|betrag|amount|total)\b/iu;

const asciiDigits = (value) => value.replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));

export function moneyFields(line) {
  const normalized = asciiDigits(line)
    .replace(/[−–]/g, '-').replace(/’/g, "'").replace(/٫/g, '.');
  return [...normalized.matchAll(/(?<![\d.,'])(-\s*|\+)?(\d{1,3}(?:'\d{3})+|\d+)\s*[.,]\s*(\d{2}|-)(?!\d|[.,]\s*\d)(-?)/g)]
    .map(match => {
      const [value, sign, francs, cents, suffix] = match;
      return {
        index: match.index,
        end: match.index + value.length,
        cents: (sign?.startsWith('-') || suffix === '-' ? -1 : 1) *
          (Number(francs.replace(/'/g, '')) * 100 + (cents === '-' ? 0 : Number(cents))),
      };
    })
    .filter(({ cents }) => Number.isSafeInteger(cents) && Math.abs(cents) <= 100000000);
}

export function moneyAmounts(line) {
  return moneyFields(line).map(({ cents }) => cents);
}

export function finalTotalLine(line) {
  const prefix = totalLabel.exec(line);
  return Boolean(prefix && !otherTotal.test(line) && !discountSummary.test(line) &&
    /^(?:\s|(?:in\s+)?chf|فرانک|fr\.|[-:−–+.,٫'’*?]|[\p{Nd}OIl]|\[\s*\d+\s*\])*$/iu.test(line.slice(prefix[0].length)));
}

export function printedDate(text) {
  const dates = new Set();
  for (const [, year, month, day, localDay, localMonth, localYear] of asciiDigits(text).matchAll(datePattern)) {
    const yyyy = year ?? localYear;
    if (!/^(?:19|20|21)\d{2}$/.test(yyyy)) continue;
    const candidate = `${yyyy}-${(month ?? localMonth).padStart(2, '0')}-${(day ?? localDay).padStart(2, '0')}`;
    const date = new Date(`${candidate}T12:00:00Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === candidate) dates.add(candidate);
  }
  return dates.size === 1 ? [...dates][0] : null;
}

export function redactReceipt(text) {
  const date = printedDate(text);
  const lines = [];
  let hasPrice = false;
  for (const row of text.split(/\r?\n/)) {
    const line = row.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    if (payment.test(line)) {
      if (hasPrice) break;
      continue;
    }
    if (!line || /^Date \d{4}-\d{2}-\d{2}$/i.test(line) || footer.test(line) || savings.test(line) ||
        (discountSummary.test(line) && !receiptColumns.test(line))) continue;
    const safe = line.replace(/\b(?:\d[ -]?){12,}(?=\D|$)/g, '[شماره حذف شد]');
    if (!moneyAmounts(safe).length && /\b(?:\d[ -]?){7,}\b/.test(safe)) continue;
    lines.push(safe);
    if (moneyAmounts(safe).length) {
      if (hasPrice && finalTotalLine(safe)) break;
      hasPrice = true;
    }
  }
  if (date) lines.push(`Date ${date}`);
  return lines;
}
