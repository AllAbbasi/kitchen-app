const units = new Map();

function addUnit(dimension, factor, aliases) {
  for (const alias of aliases) units.set(alias, { dimension, factor });
}

addUnit('mass', 1n, ['گرم', 'g', 'gram', 'grams']);
addUnit('mass', 1000n, ['کیلو', 'کیلو گرم', 'کیلوگرم', 'kg', 'kilogram', 'kilograms']);
addUnit('volume', 1n, ['میلی لیتر', 'میلیلیتر', 'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres']);
addUnit('volume', 1000n, ['لیتر', 'l', 'liter', 'liters', 'litre', 'litres']);
addUnit('count', 1n, ['', 'عدد', 'دانه', 'pcs', 'piece', 'pieces']);
addUnit('pack', 1n, ['بسته', 'pack', 'packs', 'packet', 'packets']);
addUnit('can', 1n, ['قوطی', 'can', 'cans']);
addUnit('bottle', 1n, ['بطری', 'bottle', 'bottles']);
addUnit('jar', 1n, ['شیشه', 'jar', 'jars']);
addUnit('bag', 1n, ['کیسه', 'bag', 'bags']);
addUnit('pouch', 1n, ['پاکت', 'pouch', 'pouches']);

const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
const arabicDigits = '٠١٢٣٤٥٦٧٨٩';

export function parseQuantity(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim()
    .replace(/[۰-۹]/g, digit => String(persianDigits.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String(arabicDigits.indexOf(digit)))
    .replace(/[٫,]/g, '.');
  const match = /^(\d{1,12})(?:\.(\d{1,3}))?\s*([\p{L}\s\u200c]*)$/u.exec(normalized);
  if (!match) return null;
  const [, whole, fraction = '', label] = match;
  const key = label.toLowerCase().replace(/[\s\u200c]+/g, ' ').replace(/ك/g, 'ک').replace(/ي/g, 'ی').trim();
  const unit = units.get(key);
  if (!unit) return null;
  const valueInBase = (BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'))) * unit.factor;
  return { ...unit, valueInBase, label };
}

/** Add compatible measurements exactly. Return null when the entries should remain separate stock lots. */
export function combinePurchaseQuantities(existing, incoming) {
  const stock = parseQuantity(existing);
  const purchase = parseQuantity(incoming);
  if (!stock || !purchase || stock.dimension !== purchase.dimension) return null;

  const sum = stock.valueInBase + purchase.valueInBase;
  const displayUnit = sum % stock.factor === 0n ? stock : purchase;
  const divisor = displayUnit.factor * 1000n;
  const whole = sum / divisor;
  const fraction = (sum % divisor * 1000n / divisor).toString().padStart(3, '0').replace(/0+$/, '');
  const persian = /[۰-۹٠-٩\p{Script=Arabic}]/u.test(existing);
  const decimal = fraction ? `${whole}${persian ? '٫' : '.'}${fraction}` : whole.toString();
  const formatted = persian ? decimal.replace(/\d/g, digit => persianDigits[Number(digit)]) : decimal;
  return displayUnit.label ? `${formatted} ${displayUnit.label}` : formatted;
}
