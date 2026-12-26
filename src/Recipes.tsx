import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MouseEvent, ReactNode, SetStateAction } from 'react';
import {
  ArrowLeft, ArrowRight, BookOpen, ChefHat, ChevronDown, Clock3, ExternalLink,
  Heart, Layers3, Search, Users, X,
} from 'lucide-react';
import { request } from './api';
import { isEnglish, label, locale, t } from './language';
import type { Mutate } from './types';
import './recipes.css';

export type Recipe = {
  id: string;
  name: string;
  summary: string;
  kind: 'recipe' | 'collection';
  category: string;
  time: number | null;
  servings: number | null;
  tags: string[];
  image: string | null;
  source: string | null;
  favorite: boolean;
  itemCount: number | null;
  // Compact list for matching against the pantry, see catalogue/recipe-match.mjs.
  ingredients?: string[];
};

type RecipeDetail = {
  markdown: string;
  ingredients: string[];
  steps: { name: string; text: string }[];
};

type Scope = 'all' | 'quick' | 'favorites' | 'collections';
const pageSize = 18;
const number = new Intl.NumberFormat(locale);
const OpenArrow = isEnglish ? ArrowRight : ArrowLeft;
const BackArrow = isEnglish ? ArrowLeft : ArrowRight;
const scopes: { id: Scope; label: string; icon: typeof BookOpen }[] = [
  { id: 'all', label: t('همهٔ دستورها', 'All recipes'), icon: BookOpen },
  { id: 'quick', label: t('تا ۳۰ دقیقه', 'Up to 30 min'), icon: Clock3 },
  { id: 'favorites', label: t('علاقه‌مندی‌ها', 'Favourites'), icon: Heart },
  { id: 'collections', label: t('مجموعه‌ها', 'Collections'), icon: Layers3 },
];

function normalize(text: string) {
  return text.toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function duration(minutes: number) {
  if (minutes < 60) return `${number.format(minutes)} ${t('دقیقه', 'min')}`;
  const hours = `${number.format(Math.floor(minutes / 60))} ${t('ساعت', 'hr')}`;
  const remainder = minutes % 60;
  return remainder ? `${hours}${t(' و ', ' ')}${number.format(remainder)} ${t('دقیقه', 'min')}` : hours;
}

function safeExternalLink(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function photoUrl(value: string | null) {
  if (value && /^\/recipe-images\/[^\\/?#]+\.(?:avif|gif|jpe?g|png|webp)$/i.test(value)) return value;
  return null;
}

export function RecipePhoto({ recipe, className, eager = false }: { recipe: Recipe; className: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = photoUrl(recipe.image);
  const Placeholder = recipe.kind === 'collection' ? Layers3 : ChefHat;
  return (
    <div className={className}>
      {src && !failed ? (
        <img src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : <Placeholder className="recipes-photo-fallback" aria-hidden="true" />}
    </div>
  );
}

function FavoriteButton({ recipe, pending, onToggle }: { recipe: Recipe; pending: boolean; onToggle: () => void }) {
  const label = recipe.favorite ? t('برداشتن از علاقه‌مندی‌ها', 'Remove from favourites') : t('افزودن به علاقه‌مندی‌ها', 'Add to favourites');
  return (
    <button
      type="button" className="recipes-favorite" aria-label={`${label}${t('، ', ', ')}${recipe.name}`}
      aria-pressed={recipe.favorite} title={label} disabled={pending} onClick={onToggle}
    >
      <Heart size={19} aria-hidden="true" />
    </button>
  );
}

function RecipeCard({ recipe, pending, onOpen, onToggle }: { recipe: Recipe; pending: boolean; onOpen: () => void; onToggle: () => void }) {
  const collection = recipe.kind === 'collection';
  return (
    <article className="recipes-card">
      <RecipePhoto recipe={recipe} className="recipes-card-photo" />
      <div className="recipes-card-body">
        <span className="recipes-category-tag">{label(recipe.category)}</span>
        <h2><button type="button" className="recipes-card-open" onClick={onOpen} dir="auto">{recipe.name}</button></h2>
        {recipe.summary && <p dir="auto">{recipe.summary}</p>}
        <div className="recipes-card-footer">
          {recipe.time != null && <span><Clock3 size={16} aria-hidden="true" />{duration(recipe.time)}</span>}
          {collection && recipe.itemCount != null && <span><Layers3 size={16} aria-hidden="true" />{number.format(recipe.itemCount)} {t('مورد', recipe.itemCount === 1 ? 'item' : 'items')}</span>}
          <OpenArrow className="recipes-card-arrow" size={18} aria-hidden="true" />
        </div>
      </div>
      <FavoriteButton recipe={recipe} pending={pending} onToggle={onToggle} />
    </article>
  );
}

const inlineTokens = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|(https?:\/\/[^\s<>)]+)/g;

function recipeInline(text: string, findRecipe: (target: string) => string | undefined, onOpen: (id: string) => void) {
  const nodes: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(inlineTokens)) {
    const index = match.index ?? end;
    const [, target, title, linkTitle, link, strong, code, bareUrl] = match;
    nodes.push(text.slice(end, index));
    if (target) {
      const id = findRecipe(target);
      nodes.push(id ? (
        <button className="recipes-inline-link" type="button" key={index} onClick={() => onOpen(id)}>{title || target}</button>
      ) : title || target);
    } else if (strong) {
      nodes.push(<strong key={index}>{strong}</strong>);
    } else if (code) {
      nodes.push(<code key={index}>{code}</code>);
    } else {
      const url = safeExternalLink(link || bareUrl);
      nodes.push(url ? <a key={index} href={url} target="_blank" rel="noopener noreferrer">{linkTitle || bareUrl}</a> : match[0]);
    }
    end = index + match[0].length;
  }
  nodes.push(text.slice(end));
  return nodes;
}

function RecipeMarkdown({ detail, findRecipe, onOpen }: { detail: RecipeDetail; findRecipe: (target: string) => string | undefined; onOpen: (id: string) => void }) {
  const markdown = detail.markdown.replace(/^\s*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
  const lines = markdown.split(/\r?\n/).filter((line) => !/^\s*[-*]\s*$/.test(line))
    .filter((line, index, all) => !/^#{2,}\s/.test(line) || /^(?!#{1,2}\s)./.test(all.slice(index + 1).find((next) => next.trim()) ?? '## '));
  const blocks: ReactNode[] = [];
  const inline = (line: string) => recipeInline(line, findRecipe, onOpen);
  let skipLevel = 0;
  let list: ReactNode[] = [];
  let listKind: 'ol' | 'ul' = 'ul';

  const flushList = () => {
    if (!list.length) return;
    const List = listKind;
    blocks.push(<List key={`list-${blocks.length}`}>{list}</List>);
    list = [];
  };

  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (skipLevel && level > skipLevel) continue;
      skipLevel = 0;
      if (level === 1) continue;
      const plain = normalize(heading[2]);
      if ((detail.ingredients.length && /^(مواد لازم|مواد اولیه)$/.test(plain)) ||
          (detail.steps.length && /^(مراحل|مراحل پخت|طرز تهیه)$/.test(plain))) {
        skipLevel = level;
        continue;
      }
      flushList();
      const Heading = level > 2 ? 'h4' : 'h3';
      blocks.push(<Heading key={index}>{inline(heading[2])}</Heading>);
      continue;
    }
    if (skipLevel) continue;
    if (!line || /^-{3,}$/.test(line) || /^!\[[^\]]*\]\(/.test(line)) {
      flushList();
      continue;
    }
    const bullet = /^(\d+\.|[-*])\s+(.+)$/.exec(line);
    if (bullet) {
      const kind = /\d/.test(bullet[1]) ? 'ol' : 'ul';
      if (kind !== listKind) flushList();
      listKind = kind;
      list.push(<li key={index}>{inline(bullet[2])}</li>);
      continue;
    }
    flushList();
    if (line.startsWith('>')) {
      const quote = line.replace(/^>\s*(?:\[!\w+\]\s*)?/, '');
      blocks.push(<blockquote key={index}>{inline(quote)}</blockquote>);
    } else {
      blocks.push(<p key={index}>{inline(line)}</p>);
    }
  }
  flushList();
  return <div className="recipes-markdown" dir="auto">{blocks}</div>;
}

function RecipeContents({ recipe, findRecipe, onOpen, mutate }: {
  recipe: Recipe;
  findRecipe: (target: string) => string | undefined;
  onOpen: (id: string) => void;
  mutate: Mutate;
}) {
  const [detail, setDetail] = useState<RecipeDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [checked, setChecked] = useState<Set<number>>(() => new Set());
  const [cookStatus, setCookStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  useEffect(() => {
    const controller = new AbortController();
    request<RecipeDetail>(`/api/recipe?id=${encodeURIComponent(recipe.id)}`, { signal: controller.signal })
      .then((loaded) => { if (!controller.signal.aborted) setDetail(loaded); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [recipe.id, retry]);

  if (failed) return (
    <div className="recipes-detail-status" role="alert">
      <p>{t('نمایش این دستور ممکن نشد.', 'Could not load this recipe.')}</p>
      <button type="button" className="recipes-secondary-button" onClick={() => { setFailed(false); setRetry(retry + 1); }}>{t('تلاش دوباره', 'Try again')}</button>
    </div>
  );
  if (!detail) return <p className="recipes-detail-status" role="status">{t('در حال بارگذاری دستور…', 'Loading recipe…')}</p>;
  const { ingredients, steps } = detail;
  const source = safeExternalLink(recipe.source);

  function toggleIngredient(index: number) {
    setChecked((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  async function markCooked() {
    setCookStatus('saving');
    const saved = await mutate({ op: 'recipe.cooked', name: recipe.id });
    setCookStatus(saved ? 'saved' : 'idle');
  }

  return (
    <>
      <div className={`recipes-detail-grid${ingredients.length && steps.length ? ' recipes-detail-grid-split' : ''}`}>
        {ingredients.length > 0 && (
          <section className="recipes-ingredients" aria-labelledby="recipes-ingredients-title">
            <div className="recipes-detail-section-title">
              <h3 id="recipes-ingredients-title">{t('مواد لازم', 'Ingredients')}</h3>
              <span aria-label={t(`${number.format(checked.size)} مورد آماده از ${number.format(ingredients.length)}`, `${number.format(checked.size)} of ${number.format(ingredients.length)} ready`)}>
                {number.format(checked.size)} {t('از', 'of')} {number.format(ingredients.length)}
              </span>
            </div>
            <ul role="list">
              {ingredients.map((ingredient, index) => (
                <li key={index}>
                  <label>
                    <input type="checkbox" checked={checked.has(index)} onChange={() => toggleIngredient(index)} />
                    <span dir="auto">{ingredient}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )}
        {steps.length > 0 && (
          <section className="recipes-steps">
            <h3>{t('مراحل آماده‌سازی', 'Method')}</h3>
            <ol role="list">
              {steps.map(({ name, text }, index) => (
                <li key={index}>
                  <span className="recipes-step-number" aria-hidden="true">{number.format(index + 1)}</span>
                  <div>{name && <h4 dir="auto">{name}</h4>}<p dir="auto">{text}</p></div>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      {/* Notes and the recipe's own text stay in view; nothing is folded away. */}
      <RecipeMarkdown findRecipe={findRecipe} onOpen={onOpen}
        // The header already shows this line.
        detail={{ ...detail, markdown: detail.markdown.split('\n').filter((line) => line.trim() !== recipe.summary.trim()).join('\n') }} />
      {recipe.kind === 'recipe' && (
        <div className="recipes-detail-actions">
          <button type="button" className="recipes-cooked" disabled={cookStatus !== 'idle'} onClick={markCooked}>
            <ChefHat size={18} aria-hidden="true" />
            {cookStatus === 'saved' ? t('در دفتر پخت ثبت شد', 'Cooking logged') : cookStatus === 'saving' ? t('در حال ثبت…', 'Saving…') : t('این غذا را پختم', 'I cooked this')}
          </button>
          {source && <a href={source} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> {t('منبع دستور', 'Recipe source')}</a>}
        </div>
      )}
    </>
  );
}

export function useFavorite(setRecipes: Dispatch<SetStateAction<Recipe[] | null>>, mutate: Mutate) {
  const [pending, setPending] = useState<Set<string>>(() => new Set());

  async function toggle(recipe: Recipe) {
    setPending((previous) => new Set(previous).add(recipe.id));
    try {
      const favorite = !recipe.favorite;
      if (await mutate({ op: 'recipe.favorite', name: recipe.id, favorite })) {
        setRecipes((previous) => previous?.map((entry) => entry.id === recipe.id ? { ...entry, favorite } : entry) ?? null);
      }
    } finally {
      setPending((previous) => {
        const next = new Set(previous);
        next.delete(recipe.id);
        return next;
      });
    }
  }

  return { pending, toggle };
}

// Opens the last id in `history`; `extra` sits between the header and the recipe.
export function RecipeDialog({ recipes, history, setHistory, mutate, pending, onToggle, extra }: {
  recipes: Recipe[] | null;
  history: string[];
  setHistory: Dispatch<SetStateAction<string[]>>;
  mutate: Mutate;
  pending: Set<string>;
  onToggle: (recipe: Recipe) => Promise<void>;
  extra?: (recipe: Recipe) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const activeId = history.at(-1);
  const active = recipes?.find((recipe) => recipe.id === activeId);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (activeId) {
      if (!element.open) element.showModal();
      element.scrollTop = 0;
      dialogHeading.current?.focus();
    } else if (element.open) {
      element.close();
    }
  }, [activeId]);

  function openRecipe(id: string) {
    setHistory((previous) => previous.at(-1) === id ? previous : [...previous, id]);
  }

  function findRecipe(target: string) {
    const basename = target.split('/').at(-1);
    return recipes?.find((recipe) => recipe.id === target)?.id
      ?? recipes?.find((recipe) => recipe.id.split('/').at(-1) === target || recipe.name === target || recipe.name === basename)?.id;
  }

  function onBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) setHistory([]);
  }

  return (
    <dialog ref={dialog} className="recipes-dialog" aria-labelledby="recipes-dialog-title" onClick={onBackdrop} onClose={() => setHistory([])}>
      {active && (
        <div className="recipes-dialog-inner">
          <div className="recipes-dialog-toolbar">
            {history.length > 1 && (
              <button type="button" className="recipes-dialog-back" onClick={() => setHistory((previous) => previous.slice(0, -1))}>
                <BackArrow size={18} aria-hidden="true" /> {t('دستور قبلی', 'Previous recipe')}
              </button>
            )}
            <button type="button" className="recipes-close" aria-label={t('بستن دستور', 'Close recipe')} onClick={() => setHistory([])}><X size={21} aria-hidden="true" /></button>
          </div>
          <header className="recipes-dialog-header">
            <div className="recipes-dialog-meta">
              <span className="recipes-category-tag">{label(active.category)}</span>
              <h2 id="recipes-dialog-title" tabIndex={-1} ref={dialogHeading} dir="auto">{active.name}</h2>
              {active.summary && <p dir="auto">{active.summary}</p>}
              <div className="recipes-dialog-stats">
                {active.time != null && <span><Clock3 size={17} aria-hidden="true" />{duration(active.time)}</span>}
                {active.servings != null && <span><Users size={17} aria-hidden="true" />{number.format(active.servings)} {t('نفر', active.servings === 1 ? 'serving' : 'servings')}</span>}
              </div>
            </div>
            <RecipePhoto key={active.id} recipe={active} className="recipes-dialog-photo" eager />
            <FavoriteButton recipe={active} pending={pending.has(active.id)} onToggle={() => { void onToggle(active); }} />
          </header>
          {extra?.(active)}
          <RecipeContents key={active.id} recipe={active} findRecipe={findRecipe} onOpen={openRecipe} mutate={mutate} />
        </div>
      )}
    </dialog>
  );
}

export function Recipes({ mutate }: { mutate: Mutate }) {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [limit, setLimit] = useState(pageSize);
  const [recipeHistory, setRecipeHistory] = useState<string[]>([]);
  const { pending: pendingFavorite, toggle: toggleFavorite } = useFavorite(setRecipes, mutate);

  useEffect(() => {
    const controller = new AbortController();
    request<Recipe[]>('/api/recipes', { signal: controller.signal })
      .then((loaded) => { if (!controller.signal.aborted) setRecipes(loaded); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [retry]);

  const categories = useMemo(() => [...new Set(recipes?.filter((recipe) => recipe.kind === 'recipe').map((recipe) => recipe.category))]
    .filter(Boolean).sort((left, right) => label(left).localeCompare(label(right), locale)), [recipes]);

  const filtered = useMemo(() => {
    const words = normalize(query).split(' ').filter(Boolean);
    return (recipes ?? []).filter((recipe) => {
      if (scope === 'quick' && (recipe.time == null || recipe.time > 30)) return false;
      if (scope === 'favorites' && !recipe.favorite) return false;
      if (scope === 'collections' && recipe.kind !== 'collection') return false;
      if (scope === 'all' && !words.length && recipe.kind === 'collection') return false;
      if (category && recipe.category !== category) return false;
      if (!words.length) return true;
      const searchable = normalize(`${recipe.name} ${recipe.category} ${label(recipe.category)} ${recipe.summary} ${recipe.tags.join(' ')}`);
      return words.every((word) => searchable.includes(word));
    });
  }, [recipes, scope, category, query]);

  function openRecipe(id: string) {
    setRecipeHistory((history) => history.at(-1) === id ? history : [...history, id]);
  }

  return (
    <section className="recipes-page" dir={isEnglish ? 'ltr' : 'rtl'} aria-labelledby="recipes-title">
      <header className="recipes-page-heading">
        <h1 id="recipes-title">{t('دستور پخت', 'Recipes')}</h1>
      </header>
      <div className="recipes-toolbar">
        <div className="recipes-search-row">
          <label className="recipes-search">
            <Search size={20} aria-hidden="true" />
            <input type="search" aria-label={t('جست‌وجوی دستور پخت', 'Search recipes')} placeholder={t('نام غذا یا دسته', 'Recipe name or category')} value={query} onChange={(event) => { setQuery(event.target.value); setLimit(pageSize); }} />
          </label>
          <label className="recipes-category-select">
            <select aria-label={t('دستهٔ دستور پخت', 'Recipe category')} value={category} disabled={scope === 'collections'} onChange={(event) => { setCategory(event.target.value); setLimit(pageSize); }}>
              <option value="">{t('همهٔ دسته‌ها', 'All categories')}</option>
              {categories.map((entry) => <option key={entry} value={entry}>{label(entry)}</option>)}
            </select>
            <ChevronDown size={17} aria-hidden="true" />
          </label>
        </div>
        <div className="recipes-scopes" role="group" aria-label={t('فیلتر دستور پخت', 'Filter recipes')}>
          {scopes.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-pressed={scope === id} onClick={() => { setScope(id); setLimit(pageSize); if (id === 'collections') setCategory(''); }}>
              <Icon size={16} aria-hidden="true" />{label}
            </button>
          ))}
        </div>
      </div>
      {failed ? (
        <div className="recipes-empty" role="alert">
          <BookOpen aria-hidden="true" />
          <h2>{t('نمایش دستورها ممکن نشد', 'Could not load recipes')}</h2>
          <button type="button" className="recipes-secondary-button" onClick={() => { setFailed(false); setRetry(retry + 1); }}>{t('تلاش دوباره', 'Try again')}</button>
        </div>
      ) : !recipes ? (
        <p className="recipes-count" role="status">{t('در حال بارگذاری دستورها…', 'Loading recipes…')}</p>
      ) : !filtered.length ? (
        <div className="recipes-empty" role="status">
          {scope === 'favorites' ? <Heart aria-hidden="true" /> : <Search aria-hidden="true" />}
          <h2>{scope === 'favorites' && !query && !category ? t('هنوز دستور محبوبی ذخیره نکرده‌اید', 'No favourites saved yet') : t('دستوری پیدا نشد', 'No recipes found')}</h2>
          {scope === 'favorites' && !query && !category ? <p>{t('روی قلب کنار دستور بزنید تا اینجا ذخیره شود.', 'Tap the heart on a recipe to save it here.')}</p> : (
            <button type="button" className="recipes-secondary-button" onClick={() => { setScope('all'); setQuery(''); setCategory(''); setLimit(pageSize); }}>{t('پاک کردن فیلترها', 'Clear filters')}</button>
          )}
        </div>
      ) : (
        <>
          <p className="recipes-count" role="status">{number.format(filtered.length)} {scope === 'collections'
            ? t('مجموعه', filtered.length === 1 ? 'collection' : 'collections')
            : t('نتیجه', filtered.length === 1 ? 'result' : 'results')}</p>
          <div className="recipes-grid">
            {filtered.slice(0, limit).map((recipe) => <RecipeCard key={recipe.id} recipe={recipe} pending={pendingFavorite.has(recipe.id)} onOpen={() => openRecipe(recipe.id)} onToggle={() => { void toggleFavorite(recipe); }} />)}
          </div>
          {limit < filtered.length && (
            <div className="recipes-more">
              <button type="button" className="recipes-secondary-button" onClick={() => setLimit((previous) => previous + pageSize)}>{t('نمایش بیشتر', 'Show more')} <ChevronDown size={17} aria-hidden="true" /></button>
            </div>
          )}
        </>
      )}
      <RecipeDialog recipes={recipes} history={recipeHistory} setHistory={setRecipeHistory} mutate={mutate} pending={pendingFavorite} onToggle={toggleFavorite} />
    </section>
  );
}
