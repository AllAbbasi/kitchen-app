import { normalizeFa } from '../../lib/categorize.mjs';
import { exactProductName, productKey, productPurchasedOn, PURCHASED_PROP } from '../catalogue/items.mjs';
import { parseQuantity } from '../purchases/quantity.mjs';
import { menu, quickMeals } from './menu.mjs';

// A general name can suggest an item to check, but cannot prove its variety or preparation.
const alternatives = {
  chickpeas: ['Chickpeas', 'نخود پخته', 'کنسرو نخود', 'Canned chickpeas'],
  parsley: ['Parsley'], bread: ['Bread', 'Toast bread', 'Baguette', 'Half-white bread', 'Brown bread'],
  feta: ['Feta'], thyme: ['Thyme', 'آویشن'],
  tagliatelle: ['Tagliatelle', 'تالیاتله', 'تالیاتله بدون تخم‌مرغ'], tortillas: ['Tortillas', 'ترتیلا'],
  kidneyBeans: ['Kidney beans', 'لوبیا قرمز'], whiteBeans: ['White beans', 'لوبیا سفید', 'Canned white beans'],
  paprika: ['Paprika', 'پاپریکا'], sesame: ['Sesame', 'کنجد'], yogurt: ['Yogurt', 'ماست چکیده'],
  mint: ['Mint'], basil: ['Basil'], dill: ['Dill', 'شوید'],
  rosemary: ['Rosemary', 'رزماری'], ginger: ['Ginger'], lentils: ['Lentils', 'Red lentils'],
  orzo: ['Orzo', 'پاستای برنجی‌شکل بدون تخم‌مرغ'], spaghetti: ['Spaghetti', 'اسپاگتی', 'اسپاگتی بدون تخم‌مرغ'],
  vermicelli: ['رشته سوپ بدون تخم‌مرغ'], couscous: ['Couscous', 'کوسکوس'],
  cumin: ['Cumin', 'زیره'], curry: ['Curry powder', 'کاری'], peppers: ['Bell peppers'],
  peanutButter: ['Peanut butter'], cinnamon: ['Cinnamon'], basmati: ['Rice'], polenta: ['Polenta', 'پولنتا'],
  lemon: ['Lemon'], walnuts: ['گردو'],
};
const meals = [
  ...menu.flatMap(food => food.dishes.map(dish => ({
    ...dish, ingredients: [[food.id, food.en, food.fa, dish.ideal], ...dish.extras],
  }))),
  ...quickMeals,
];
const foods = new Map();
const precise = new Map();
const possible = new Map();
for (const { ingredients } of meals) for (const [id, en, fa] of ingredients) {
  if (foods.has(id)) continue;
  const key = productKey(fa);
  foods.set(id, { id, en, fa, unit: id === 'eggs' ? 'count' : 'g', key });
  for (const label of [en, fa]) precise.set(normalizeFa(label), key);
  for (const label of [en, fa, ...(alternatives[id] ?? [])]) possible.set(productKey(label), key);
}
export const ingredients = [...foods.values()];

// Only explicit mass is counted. A receipt description or a "pack" is not a weight on hand.
export function pantryMatches(state) {
  const available = new Map();
  if (!state) return available;
  for (const { items } of state.inventory) for (const { name, props, low } of items) {
    const dates = [props.مصرف, props.انقضا].filter(Boolean).map(value => productPurchasedOn({ [PURCHASED_PROP]: value }));
    const due = dates.filter(Boolean).sort()[0] ?? '';
    if (due && due < state.today) continue;
    const exact = precise.get(normalizeFa(name)) ?? precise.get(normalizeFa(exactProductName(name)));
    const key = exact ?? possible.get(productKey(name));
    if (!key) continue;
    const quantity = parseQuantity(props.مقدار);
    const grams = quantity?.dimension === 'mass' ? Number(quantity.valueInBase / 1000n) : null;
    if (grams === 0 || quantity?.valueInBase === 0n) continue;
    const stock = available.get(key) ?? { grams: 0, todayOnly: 0, uncertain: false, due: '' };
    // A pack without a weight can still be available for one or both dinners.
    if (due === state.today && (!available.has(key) || stock.expiresToday)) stock.expiresToday = true;
    else delete stock.expiresToday;
    if (low && (!available.has(key) || stock.low)) stock.low = true;
    else delete stock.low;
    if (!exact || low || !grams || grams > 100000 || dates.includes(null)) stock.uncertain = true;
    else {
      stock.grams += grams;
      if (due === state.today) stock.todayOnly += grams;
    }
    if (due && (!stock.due || due < stock.due)) stock.due = due;
    available.set(key, stock);
  }
  // Pasta is pasta: another shape at home is worth offering, without trusting its weight.
  const shapes = ['pasta', 'spaghetti', 'tagliatelle'].map(id => foods.get(id).key);
  const shape = shapes.map(key => available.get(key)).find(Boolean);
  if (shape) for (const key of shapes) {
    if (!available.has(key)) available.set(key, { ...shape, grams: 0, todayOnly: 0, uncertain: true });
  }
  return available;
}

// Public selections only live in memory. Overrides in the private kitchen keep
// the recorded use-by dates and low-stock flags on selected pantry items.
export function selectedStock(ids, pantry = new Map()) {
  const stock = new Map();
  for (const id of ids) {
    const food = foods.get(id);
    if (food) stock.set(food.key, pantry.get(food.key) ?? { grams: 0, uncertain: true, due: '' });
  }
  return stock;
}

function availability(stock, id, night) {
  const item = stock.get(foods.get(id).key);
  return night && item?.expiresToday ? undefined : item;
}

// Ignore incidental matches such as a spice or a squeeze of lemon. Each
// suggestion must use at least one substantial ingredient on hand.
export function rankMeals(stock, night = 0) {
  const matches = [];
  for (const meal of meals) {
    let count = 0;
    let substantial = false;
    let due = '';
    for (const [id, , , portion] of meal.ingredients) {
      const present = availability(stock, id, night);
      if (!present) continue;
      count++;
      if (portion >= 40 || id === 'eggs') substantial = true;
      if (present.due && (!due || present.due < due)) due = present.due;
    }
    if (substantial) matches.push({ meal, count, missing: meal.ingredients.length - count, due: due || 'z' });
  }
  return matches.sort((a, b) => a.missing - b.missing || a.due.localeCompare(b.due) ||
    b.count - a.count || a.meal.minutes - b.meal.minutes).map(match => match.meal);
}

// Recipe amounts serve as a cooking guide. No estimate of remaining weight
// participates in suggestions or shopping decisions.
export function planRows(dinners, stock, people, firstNight = 0) {
  const rows = new Map();
  for (const [night, meal] of dinners.entries()) for (const [id, , , portion] of meal.ingredients) {
    const match = availability(stock, id, firstNight + night);
    const row = rows.get(id) ?? { ...foods.get(id), need: 0, missing: 0, have: true, low: false, expiresToday: false };
    row.need += portion * people;
    if (!match) {
      row.have = false;
      row.missing += portion * people;
    }
    if (match?.low) row.low = true;
    if (match?.expiresToday) row.expiresToday = true;
    rows.set(id, row);
  }
  return [...rows.values()];
}

export function stockFor(stock, product) {
  const key = precise.get(normalizeFa(product.fa));
  if (key) return stock.get(key);
  return stock.get(productKey(product.fa)) ?? stock.get(productKey(product.en));
}

export function featured(stock) {
  return menu.filter(entry => stockFor(stock, entry)).sort((a, b) =>
    (stockFor(stock, a).due || 'z').localeCompare(stockFor(stock, b).due || 'z'));
}

const clamp = (n, lower, upper) => Math.max(lower, Math.min(upper, n));

// Balance the pack in whole grams while respecting the culinary limits of both dishes.
export function splitPack(a, b, grams, people, preferred) {
  if (![grams, people].every(Number.isInteger) || grams < 1 || grams > 100000 || people < 1 || people > 12) {
    throw new RangeError('Invalid weight or servings');
  }
  const use = clamp(grams, (a.min + b.min) * people, (a.max + b.max) * people);
  const min = Math.max(a.min * people, use - b.max * people);
  const max = Math.min(a.max * people, use - b.min * people);
  const first = clamp(Number.isInteger(preferred) ? preferred : Math.round(use * a.ideal / (a.ideal + b.ideal)), min, max);
  return { first, second: use - first, min, max, left: Math.max(0, grams - use), short: Math.max(0, use - grams) };
}

export function extrasFor(dishes, people, stock) {
  const rows = new Map();
  // Consume tonight's expiring stock first. Shared aliases draw from the same allowance.
  const used = new Map();
  for (const [night, dish] of dishes.entries()) for (const [id, en, fa, grams] of dish.extras) {
    const row = rows.get(id) ?? { id, en, fa, need: 0, missing: 0, check: false };
    const match = stockFor(stock, row);
    const need = grams * people;
    const already = used.get(match) ?? 0;
    const unavailable = night === 0 ? already : Math.max(already, match?.todayOnly ?? 0);
    const count = Math.min(need, Math.max(0, (match?.grams ?? 0) - unavailable));
    if (match) used.set(match, unavailable + count);
    row.need += need;
    row.missing += need - count;
    row.check ||= count < need && Boolean(match?.uncertain);
    rows.set(id, row);
  }
  return [...rows.values()];
}

export function bestPair(entry, grams, people, stock) {
  const candidates = [];
  let hasMatch = false;
  for (const [i, a] of entry.dishes.entries()) for (const [j, b] of entry.dishes.entries()) {
    if (i === j) continue;
    const { left, short } = splitPack(a, b, grams, people);
    const extras = extrasFor([a, b], people, stock);
    const missing = extras.filter(row => row.missing > 0).length;
    hasMatch ||= missing < extras.length;
    const deviation = Math.abs(grams - (a.ideal + b.ideal) * people);
    candidates.push({ pair: [i, j], short, left, missing, deviation });
  }
  // Trying both orders lets tonight's dinner use an ingredient that expires today.
  candidates.sort((a, b) => a.short - b.short || a.left - b.left ||
    (hasMatch ? a.missing - b.missing : 0) || a.deviation - b.deviation);
  return candidates[0].pair;
}
