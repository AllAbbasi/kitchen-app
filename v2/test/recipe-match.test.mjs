import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyRecipe, indexIngredients, parseIngredient, rankRecipes } from '../catalogue/recipe-match.mjs';

const today = '2026-12-20';
const home = (...items) => [{ title: 'میوه‌ها و صیفی‌جات', items: items.map((item) => typeof item === 'string' ? { name: item, props: {} } : item) }];
const recipe = (name, lines, extra = {}) => ({ id: name, name, kind: 'recipe', category: 'ایتالیایی', time: 30, ingredients: indexIngredients(name, lines), ...extra });
const names = (line) => parseIngredient(line).map((item) => item.name);

test('ingredient lines become product names', () => {
  assert.deepEqual(names('سینه مرغ (یا ران) : 150 گرم'), ['مرغ']);
  assert.deepEqual(names('ریحون خشک (اختیاری): ۱ قاشق'), ['ریحان']);
  assert.equal(parseIngredient('ریحون خشک (اختیاری): ۱ قاشق')[0].kind, 'staple');
  assert.deepEqual(names('خلال بادوم درختی: 2 قاشق غذاخوری'), ['بادام']);
  assert.deepEqual(names('بِی بی کورن (ذرت کوچیک)'), ['بی بی کورن']);
  assert.deepEqual(names('اسپاگتی بدون تخم‌مرغ: ۲۰۰ گرم'), ['پاستا']);
  assert.deepEqual(names('پیاز — ۱ عدد'), ['پیاز']);
  assert.deepEqual(names('نمک و فلفل: به میزان لازم'), ['نمک', 'فلفل']);
  assert.deepEqual(names('شیر نارگیل: ۱ قوطی'), ['شیر نارگیل']);
  assert.deepEqual(names('سیرترشی: ۲ عدد'), ['سیر ترشی']);
  assert.deepEqual(names('شیر ماهی: به مقدار لازم'), ['ماهی']);
});

test('roles: seasoning is a staple, what makes the dish is main', () => {
  const roles = Object.fromEntries(classifyRecipe('پاستا با قارچ', [
    'پاستا: ۲۰۰ گرم', 'قارچ: ۴ عدد', 'خامه: ۱ قاشق', 'پیاز: ۱ عدد', 'نمک: به میزان لازم', 'پودر سیر: ۱ قاشق',
  ]).map((item) => [item.name, item.role]));
  assert.deepEqual(roles, { 'پاستا': 'main', 'قارچ': 'main', 'خامه': 'secondary', 'پیاز': 'secondary', 'نمک': 'staple', 'پودر سیر': 'staple' });
  assert.deepEqual(indexIngredients('خوراک', ['مرغ یا گوشت چرخ کرده: ۳۰۰ گرم', 'کره (اختیاری): ۲۰ گرم', 'آب: ۱ لیوان']), ['*مرغ|گوشت چرخ‌کرده']);
});

test('spaghetti is pasta, and pasta on the shelf is enough for it', () => {
  const [result] = rankRecipes([recipe('اسپاگتی', ['اسپاگتی: ۲۰۰ گرم', 'سیر: ۲ حبه'])], home('پاستا', 'سیر'), today);
  assert.deepEqual(result.mains, { have: ['پاستا'], missing: [] });
  assert.deepEqual(result.missing, []);
  assert.deepEqual(rankRecipes([recipe('لازانیا', ['ورق لازانیا: ۱ بسته'])], home('پاستا'), today), []);
});

test('a missing main ingredient ranks below every complete dish', () => {
  const full = recipe('پاستا ساده', ['پاستا: ۲۰۰ گرم', 'خامه: ۱ قاشق', 'گردو: ۲۰ گرم', 'زیتون: ۵ عدد'], { time: 90 });
  const short = recipe('پاستا با مرغ', ['پاستا: ۲۰۰ گرم', 'سینه مرغ: ۳۰۰ گرم'], { time: 10 });
  const ranked = rankRecipes([short, full], home('پاستا'), today);
  assert.deepEqual(ranked.map((entry) => entry.recipe.name), ['پاستا ساده', 'پاستا با مرغ']);
  assert.deepEqual(ranked[1].mains.missing, ['مرغ']);
});

test('expiring food comes first; a passed date does not count; sweets and drinks are left out', () => {
  const inventory = home('برنج', { name: 'قارچ', props: { مصرف: '2026-12-22' } }, { name: 'اسفناج', props: { مصرف: '2026-12-01' } });
  const ranked = rankRecipes([
    recipe('کته با برنج', ['برنج: ۲ پیمانه']),
    recipe('قارچ پلو', ['برنج: ۲ پیمانه', 'قارچ: ۳۰۰ گرم']),
    recipe('خوراک اسفناج', ['اسفناج: ۴۰۰ گرم']),
    recipe('شیربرنج', ['برنج: ۱ پیمانه'], { category: 'دسر و شیرینی' }),
  ], inventory, today);
  assert.deepEqual(ranked.map((entry) => entry.recipe.name), ['قارچ پلو']);
  assert.deepEqual(ranked[0].uses, { name: 'قارچ', days: 2 });
});
