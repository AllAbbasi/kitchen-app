import { toFaDigits } from '../../lib/date.mjs';
import { englishNames } from '../catalogue/names.mjs';
import { rankRecipes } from '../catalogue/recipe-match.mjs';
import { sha256 } from './private-access.mjs';
import { getKitchenState } from './kitchen.mjs';

const pageSize = 5;
// 32 of the 64 hash digits leave room for the page within Telegram's 64-byte button data.
const recipeKey = async id => (await sha256(id)).slice(0, 32);

// Same ranking as the site. Stock is read again on each tap, so an old message
// never claims something that has since left the pantry.
export async function mealReply(db, fa, catalogue, data = '') {
  const tr = (persian, english) => fa ? persian : english;
  const number = value => fa ? toFaDigits(value) : String(value);
  const names = list => list.map(name => fa ? name : englishNames.get(name) ?? name).join(tr('، ', ', '));
  const button = (text, callback_data) => ({ text, callback_data });
  const [state, recipes] = await Promise.all([getKitchenState(db), catalogue.index()]);
  const ranked = rankRecipes(recipes, state.inventory, state.today);
  if (!ranked.length) return { text: tr('با موجودی فعلی غذایی پیدا نشد.', 'Nothing matches what is at home.') };

  const minutes = ({ time }) => time == null ? '' : ' · ' + number(time) + tr(' دقیقه', ' min');
  const lacking = ({ mains, missing }) => [...mains.missing, ...missing];
  const match = /^meal:(?:([a-f0-9]{32}):)?(\d{1,3})(:buy)?$/.exec(data);
  const pages = Math.ceil(ranked.length / pageSize);
  const page = Math.min(Number(match?.[2] ?? 0), pages - 1);

  if (match?.[1]) {
    const keys = await Promise.all(ranked.map(({ recipe }) => recipeKey(recipe.id)));
    const entry = ranked[keys.indexOf(match[1])];
    if (entry) {
      const missing = lacking(entry);
      if (match[3] && missing.length) return { buy: missing };
      const { ingredients, steps } = await catalogue.detail(entry.recipe.id);
      const lines = [
        '🍽 ' + entry.recipe.name + minutes(entry.recipe),
        missing.length ? tr('کسری: ', 'Missing: ') + names(missing) : tr('✅ همهٔ مواد موجود است', '✅ We have everything'),
        '', ...ingredients.map(line => '• ' + line),
        '', ...steps.map((step, index) => number(index + 1) + '. ' + step.text),
      ];
      let text = lines.join('\n');
      if (text.length > 3900) text = text.slice(0, 3900).replace(/\s+\S*$/u, '') + tr('…\nادامه در سایت.', '…\nThe rest is on the site.');
      return {
        text,
        reply_markup: { inline_keyboard: [
          ...(missing.length ? [[button(tr('🛒 افزودن کسری‌ها به خرید', '🛒 Buy what’s missing'), `meal:${match[1]}:${page}:buy`)]] : []),
          [button(tr('‹ غذاهای دیگر', '‹ More dishes'), 'meal:' + page)],
        ] },
      };
    }
  }

  const shown = ranked.slice(page * pageSize, (page + 1) * pageSize);
  const lines = [tr('🍽 پیشنهاد غذا', '🍽 What shall we cook?')];
  const rows = [];
  for (const [index, entry] of shown.entries()) {
    const missing = lacking(entry);
    const rest = missing.length - 3;
    const label = number(page * pageSize + index + 1) + '. ' + entry.recipe.name;
    lines.push('', label + minutes(entry.recipe), missing.length
      ? tr('کسری: ', 'Missing: ') + names(missing.slice(0, 3)) + (rest > 0 ? tr(` و ${number(rest)} قلم دیگر`, ` and ${rest} more`) : '')
      : tr('✅ همهٔ مواد موجود است', '✅ We have everything'));
    rows.push([button(label.length > 60 ? label.slice(0, 59) + '…' : label, `meal:${await recipeKey(entry.recipe.id)}:${page}`)]);
  }
  const turn = [];
  if (page) turn.push(button(tr('قبلی', 'Previous'), 'meal:' + (page - 1)));
  if (page + 1 < pages) turn.push(button(tr('بعدی', 'Next'), 'meal:' + (page + 1)));
  if (turn.length) rows.push(turn);
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: rows } };
}
