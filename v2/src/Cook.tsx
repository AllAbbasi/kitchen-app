import { useEffect, useMemo, useState } from 'react';
import { Check, Clock3, Plus } from 'lucide-react';
import { productKey } from '../catalogue/items.mjs';
import { rankRecipes, type RankedRecipe } from '../catalogue/recipe-match.mjs';
import { request } from './api';
import { isEnglish, label, locale, productLabel, t } from './language';
import { duration, RecipeDialog, RecipePhoto, useFavorite, type Recipe } from './Recipes';
import type { AddToList, KitchenState, Mutate } from './types';
import './cook.css';

const pageSize = 20;
const number = new Intl.NumberFormat(locale);
const list = (names: string[]) => names.map((name) => productLabel(name)).join(t('، ', ', '));

function useRanked(state: KitchenState) {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<Recipe[]>('/api/recipes', { signal: controller.signal })
      .then((loaded) => { if (!controller.signal.aborted) setRecipes(loaded); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [retry]);
  const ranked = useMemo(() => rankRecipes(recipes ?? [], state.inventory, state.today), [recipes, state.inventory, state.today]);
  return { recipes, setRecipes, ranked, failed, reload: () => { setFailed(false); setRetry(retry + 1); } };
}

function summary({ mains, missing }: RankedRecipe<Recipe>) {
  const all = [...mains.missing, ...missing];
  if (!all.length) return t('همهٔ مواد موجود است', 'We have everything');
  const rest = all.length - 3;
  return `${t('کسری: ', 'Missing: ')}${list(all.slice(0, 3))}${rest > 0 ? t(` و ${number.format(rest)} قلم دیگر`, ` and ${rest} more`) : ''}`;
}

function Row({ entry }: { entry: RankedRecipe<Recipe> }) {
  const { recipe, uses } = entry;
  const complete = !entry.mains.missing.length && !entry.missing.length;
  return (
    <>
      <RecipePhoto recipe={recipe} className="cook-photo" />
      <span className="cook-text">
        <strong dir="auto">{recipe.name}</strong>
        <span className={complete ? 'cook-line cook-line--all' : 'cook-line'}>{summary(entry)}</span>
        {(recipe.time != null || uses) && (
          <span className="cook-meta">
            {recipe.time != null && <span><Clock3 size={14} aria-hidden="true" />{duration(recipe.time)}</span>}
            {uses && <span className="cook-soon">{productLabel(uses.name)}{t(': ', ': ')}{uses.days <= 0 ? t('تا امروز', 'use today') : t(`${number.format(uses.days)} روز تا انقضا`, `${uses.days} days left`)}</span>}
          </span>
        )}
      </span>
    </>
  );
}

function Missing({ entry, state, addToList }: { entry: RankedRecipe<Recipe>; state: KitchenState; addToList: AddToList }) {
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const onList = new Set(state.shopping
    .flatMap((section) => [...section.items, ...section.groups.flatMap((group) => group.items)])
    .filter((item) => !item.done)
    .map((item) => productKey(item.label || item.text)));
  const names = [...entry.mains.missing, ...entry.missing];
  if (!names.length) return null;
  const listed = (name: string) => added.has(name) || onList.has(productKey(name));
  const waiting = names.filter((name) => !listed(name) && !unknown.includes(name));
  const ask = unknown.find((name) => !listed(name));

  async function add(items: string[], group?: string) {
    setBusy(true);
    setFailed(false);
    for (const name of items) {
      const result = await addToList(name, group);
      if (result === 'saved') setAdded((previous) => new Set(previous).add(name));
      else if (result === 'category') setUnknown((previous) => [...previous, name]);
      else { setFailed(true); break; }
    }
    setBusy(false);
  }

  return (
    <div className="cook-missing">
      <p><strong>{t('کسری: ', 'Missing: ')}</strong>{list(names)}</p>
      {waiting.length > 0 ? (
        <button type="button" className="recipes-cooked" disabled={busy} onClick={() => { void add(waiting); }}>
          <Plus size={17} aria-hidden="true" />{t('افزودن به لیست خرید', 'Add to shopping list')}
        </button>
      ) : !ask && <p className="cook-done" role="status"><Check size={16} aria-hidden="true" />{t('در لیست خرید است', 'On the shopping list')}</p>}
      {ask && (
        <label className="cook-ask">
          {t(`$دستهٔ «{productLabel(ask)}» کدام است؟`, `Which group is ${productLabel(ask)}?`)}
          <select value="" disabled={busy} onChange={(event) => { void add([ask], event.target.value); }}>
            <option value="" disabled>{t('انتخاب دسته', 'Choose')}</option>
            {state.shopGroups.map((group) => <option key={group} value={group}>{label(group)}</option>)}
          </select>
        </label>
      )}
      {failed && <p className="cook-error" role="alert">{t('اضافه نشد. دوباره امتحان کنید.', 'Could not add. Try again.')}</p>}
    </div>
  );
}

type Props = { state: KitchenState; addToList: AddToList; mutate: Mutate };

// Ranked dishes plus the dialog that opens one of them.
function useDishes({ state, addToList, mutate }: Props) {
  const { recipes, setRecipes, ranked, failed, reload } = useRanked(state);
  const { pending, toggle } = useFavorite(setRecipes, mutate);
  const [history, setHistory] = useState<string[]>([]);
  const dialog = <RecipeDialog recipes={recipes} history={history} setHistory={setHistory} mutate={mutate} pending={pending} onToggle={toggle}
    extra={(active) => {
      const entry = ranked.find(({ recipe }) => recipe.id === active.id);
      return entry ? <Missing key={active.id} entry={entry} state={state} addToList={addToList} /> : null;
    }} />;
  const dish = (entry: RankedRecipe<Recipe>) => (
    <li key={entry.recipe.id}>
      <button type="button" onClick={() => setHistory([entry.recipe.id])}><Row entry={entry} /></button>
    </li>
  );
  return { recipes, ranked, failed, reload, dialog, dish };
}

export function Cook(props: Props) {
  const { recipes, ranked, failed, reload, dialog, dish } = useDishes(props);
  const [quick, setQuick] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const shown = quick ? ranked.filter(({ recipe }) => recipe.time != null && recipe.time <= 30) : ranked;

  return (
    <section className="recipes-page cook-page" dir={isEnglish ? 'ltr' : 'rtl'} aria-labelledby="cook-title">
      <header className="cook-heading">
        <h1 id="cook-title">{t('پیشنهاد غذا', 'What shall we cook?')}</h1>
        <button type="button" className="cook-quick" aria-pressed={quick} onClick={() => { setQuick(!quick); setLimit(pageSize); }}>
          <Clock3 size={16} aria-hidden="true" />{t('تا ۳۰ دقیقه', 'Up to 30 min')}
        </button>
      </header>
      {failed ? (
        <div className="recipes-empty" role="alert">
          <p>{t('دستورها باز نشد.', 'Could not load recipes.')}</p>
          <button type="button" className="recipes-secondary-button" onClick={reload}>{t('تلاش دوباره', 'Try again')}</button>
        </div>
      ) : !recipes ? (
        <p className="recipes-count" role="status">{t('در حال بارگیری…', 'Loading…')}</p>
      ) : !shown.length ? (
        <p className="recipes-empty" role="status">{t('با موجودی فعلی غذایی پیدا نشد.', 'Nothing matches what is at home.')}</p>
      ) : (
        <>
          <ul className="cook-list">
            {shown.slice(0, limit).map(dish)}
          </ul>
          {limit < shown.length && (
            <div className="recipes-more">
              <button type="button" className="recipes-secondary-button" onClick={() => setLimit(limit + pageSize)}>{t('بیشتر', 'More')}</button>
            </div>
          )}
        </>
      )}
      {dialog}
    </section>
  );
}

// The best three on the home page.
export function CookPreview(props: Props) {
  const { ranked, dialog, dish } = useDishes(props);
  if (!ranked.length) return null;
  return (
    <section className="cook-preview" aria-labelledby="cook-preview-title">
      <header>
        <h2 id="cook-preview-title">{t('پیشنهاد غذا', 'What shall we cook?')}</h2>
        <a href="#recipes">{t('همه', 'All')}</a>
      </header>
      <ul className="cook-list">{ranked.slice(0, 3).map(dish)}</ul>
      {dialog}
    </section>
  );
}
