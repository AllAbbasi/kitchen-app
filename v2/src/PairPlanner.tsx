import { useMemo, useState } from 'react';
import { ArrowLeftRight, ArrowUpRight, Check, ChefHat, ChevronDown, Clock3, Copy, Minus, Plus, ShoppingBasket, Users } from 'lucide-react';
import { ingredients, pantryMatches, planRows, rankMeals, selectedStock, type PlanRow } from '../pair/plan.mjs';
import { productKey } from '../catalogue/items.mjs';
import { settings, type Language } from './language';
import type { KitchenState, AddToList } from './types';
import dinnerPhoto from '../plan/two-dinners.webp';
import './pair.css';

type Props = { state?: KitchenState; addToList?: AddToList; language?: Language };
const sample = ['mushrooms', 'tagliatelle', 'parsley', 'garlic', 'lemon', 'bread', 'feta', 'thyme'];
const popular = ['tomatoes', 'eggs', 'potatoes', 'onion', 'pasta', 'pesto', 'spinach', 'carrots', 'basmati', 'chickpeas'];
const foodById = new Map(ingredients.map(food => [food.id, food]));

export function PairPlanner({ state, addToList, language = settings.ui }: Props) {
  const en = language === 'en';
  const tr = (fa: string, english: string) => en ? english : fa;
  const n = new Intl.NumberFormat(en ? 'en-GB' : 'fa-IR');
  const amount = (row: PlanRow, value = row.need) => n.format(value) +
    (row.unit === 'count' ? tr(' عدد', '') : tr(' گرم', ' g'));
  const pantry = useMemo(() => pantryMatches(state), [state]);
  const initial = state ? ingredients.filter(food => pantry.has(food.key)).map(food => food.id) : sample;
  const [selection, setSelection] = useState<string[]>();
  const [expanded, setExpanded] = useState(!!state && initial.length === 0);
  const [people, setPeople] = useState(2);
  const [choices, setChoices] = useState<string[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState('');
  const [fallback, setFallback] = useState('');
  const selected = selection ?? initial;
  const stock = selectedStock(selected, pantry);
  const options = [rankMeals(stock), rankMeals(stock, 1)];
  const first = options[0].find(dish => dish.id === choices[0]) ?? options[0][0];
  const secondOptions = options[1].filter(dish => dish.id !== first?.id);
  const second = secondOptions.find(dish => dish.id === choices[1]) ?? secondOptions[0];
  const dinners = first ? (second ? [first, second] : [first]) : [];
  const rows = planRows(dinners, stock, people).sort((a,b) => Number(a.have) - Number(b.have));
  const needed = rows.filter(row => !(checked[row.id] ?? row.have));
  const shoppingKeys = new Set(state?.shopping.flatMap(section => [
    ...section.items, ...section.groups.flatMap(group => group.items),
  ]).filter(item => !item.done).map(item => productKey(item.label)));
  const nights = [tr('امشب', 'Tonight'), tr('فردا شب', 'Tomorrow')];
  const listTitle = tr('فهرست خرید', 'Shopping list');
  const defaults = tr('آب، نمک، فلفل و روغن موجود فرض شده‌اند.', 'Assumes water, salt, pepper and oil.');
  const ready = tr('همهٔ مواد موجود است', 'All ingredients on hand');
  const sep = tr('، ', ', ');
  const printable = [
    ...dinners.flatMap((dish, i) => [nights[i] + ' · ' + dish[language],
      planRows([dish], stock, people, i).map(row => row[language] + ' ' + amount(row)).join(sep), '']),
    listTitle, ...(needed.length ? needed.map(row => '• ' + row[language] + ' — ' + amount(row, row.missing || row.need)) : [ready]),
    defaults,
  ].join('\n');
  const quick = [...new Set([...initial, ...popular])].slice(0, 12);
  const toggles = expanded ? [...quick, ...ingredients.map(food => food.id).filter(id => !quick.includes(id))] : quick;

  function choose(ids?: string[]) {
    setSelection(ids);
    setChoices([]);
    setChecked({});
    setFallback('');
  }

  function swap(night: number) {
    const siblings = options[night].filter(dish => dish.id !== dinners[1 - night]?.id);
    const index = siblings.findIndex(dish => dish.id === dinners[night].id);
    const next = dinners.map(dish => dish.id);
    next[night] = siblings[(index + 1) % siblings.length].id;
    setChoices(next);
    setChecked({});
    setFallback('');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(printable);
      setCopied(printable);
      window.setTimeout(() => setCopied(''), 2500);
    } catch { setFallback(printable); }
  }

  return <section className="pair" lang={language} dir={en ? 'ltr' : 'rtl'}>
    <div className="pair-hero">
      <div>
        <div className="pair-kicker"><ChefHat size={18}/> {tr('برنامهٔ دو شب', 'Two-night meal planner')}</div>
        <h1>{tr('امشب', 'What’s for')} <em>{tr('چه بپزیم؟', 'dinner?')}</em></h1>
        <p>{state ? tr('بر اساس موجودی خانه، غذاهایی که خرید کمتری لازم دارند اول نمایش داده می‌شوند.',
          'These dinners use your pantry. The ones that need the least shopping come first.')
          : tr('مواد موجود را انتخاب کنید تا برای امشب و فردا غذا پیشنهاد شود.',
            'Tap the ingredients you have for dinner ideas tonight and tomorrow.')}</p>
      </div>
      <img src={dinnerPhoto} alt={tr('تالیاتله و تست قارچ', 'Garlic mushroom pasta and mushroom toast')} fetchPriority="high"/>
    </div>

    <div className="pair-inputs">
      <button className="pair-pantry" aria-expanded={expanded} aria-controls="pair-toggles"
        onClick={() => setExpanded(!expanded)}>
        {state ? tr('مواد موجود', 'In your pantry') : tr('انتخاب مواد', 'Choose ingredients')}
        <b>{n.format(selected.length)}</b><ChevronDown size={16}/>
      </button>
      <div className="pair-step">
        <span><Users size={15}/> {tr('نفرات', 'People')}</span>
        <button aria-label={tr('یک نفر کمتر', 'One fewer person')} disabled={people===1} onClick={() => setPeople(people-1)}><Minus size={17}/></button>
        <b>{n.format(people)}</b>
        <button aria-label={tr('یک نفر بیشتر', 'One more person')} disabled={people===12} onClick={() => setPeople(people+1)}><Plus size={17}/></button>
      </div>
    </div>
    <div id="pair-toggles" hidden={!!state && !expanded}>
      <div className="pair-row pair-editor">
        <span>{state ? tr('تغییرات فقط برای این برنامه است.', 'Changes here apply to this plan only.')
          : selection ? tr('مواد موجود در خانه را انتخاب کنید.', 'Select what you have at home.')
          : tr('مواد نمونه را با مواد موجود خود جایگزین کنید.', 'Try this sample pantry or pick your own.')}</span>
        <div>
          <button onClick={() => choose([])} disabled={!selected.length}>{tr('پاک کردن', 'Clear')}</button>
          <button onClick={() => choose()} disabled={!selection}>
            {state ? tr('بازنشانی', 'Reset') : tr('نمونه', 'Sample')}
          </button>
        </div>
      </div>
      <div className="pair-toggles">
        {toggles.map(id => {
          const active = selected.includes(id);
          return <button key={id} aria-pressed={active} onClick={() => choose(active
            ? selected.filter(item => item !== id) : [...selected, id])}>
            {active ? <Check size={14}/> : <Plus size={14}/>}
            {foodById.get(id)![language]}
          </button>;
        })}
        <button className="pair-more" onClick={() => setExpanded(!expanded)}>
          {expanded ? tr('بستن', 'Show less') : tr('همهٔ مواد', 'Show all')}
        </button>
      </div>
    </div>

    {!dinners.length ? <p className="pair-empty" role="status">
      {tr('برای شروع یکی از مواد اصلی مانند گوجه، پاستا یا تخم‌مرغ را انتخاب کنید.',
        'Pick a main ingredient like tomatoes, pasta or eggs to see ideas.')}
      {!!state && !expanded && <button onClick={() => setExpanded(true)}>{tr('انتخاب مواد', 'Choose ingredients')}</button>}
    </p> : <>
      <div className="pair-dishes" aria-live="polite">
        {dinners.map((dish, i) => {
          const required = planRows([dish], stock, people, i);
          const have = required.filter(row => row.have);
          const missing = required.filter(row => !row.have);
          const todayOnly = have.filter(row => row.expiresToday);
          const names = (items: PlanRow[]) => items.map(row => row[language]).join(sep);
          return <article key={i}>
            <div className="pair-row"><span className="pair-kicker">{nights[i]}</span>
              <span><Clock3 size={15}/>{n.format(dish.minutes)} {tr('دقیقه', 'min')}</span></div>
            <h2>{dish[language]}</h2>
            <div className="pair-matches">
              <strong><Check size={17}/>{missing.length
                ? tr(`${n.format(have.length)} ماده از ${n.format(required.length)} ماده موجود است`,
                  `${n.format(have.length)} of ${n.format(required.length)} ingredients on hand`)
                : ready}</strong>
              <p>{names(have)}</p>
              {!!missing.length && <p className="pair-missing"><b>{tr('کسری', 'Missing')}</b> · {names(missing)}</p>}
              {!!todayOnly.length && <p><b>{tr('مهلت مصرف تا امروز', 'Use today')}</b> · {names(todayOnly)}</p>}
            </div>
            <details key={dish.id}>
              <summary>{tr('مواد و مراحل پخت', 'Ingredients & method')} <ChevronDown size={16}/></summary>
              <ul>{required.map(row => <li key={row.id}>{row[language]} · {amount(row)}</li>)}</ul>
              <ol>{dish.steps.map((step,k) => <li key={k}>{step[en ? 0 : 1]}</li>)}</ol>
            </details>
            {options[i].some(other => !dinners.includes(other)) &&
              <button className="pair-swap" aria-label={tr('تغییر غذای ', 'Swap dinner for ')+nights[i]}
                onClick={() => swap(i)}><ArrowLeftRight size={15}/>{tr('پیشنهاد بعدی', 'Swap dinner')}</button>}
          </article>;
        })}
      </div>
      <div className="pair-row pair-section-heading">
        <h2><ShoppingBasket size={22}/>{tr('مواد لازم', 'Ingredients')}</h2>
        <button className="pair-copy" onClick={copy}>{copied===printable ? <Check size={16}/> : <Copy size={16}/>}
          {copied===printable ? tr('کپی شد','Copied') : tr('کپی برنامه','Copy plan')}</button>
      </div>
      <p className="pair-note">{defaults} {tr('مقدارها برای پخت است. علامت‌ها موجودی خانه را تغییر نمی‌دهند.',
        'Amounts are for cooking. Ticks only affect this checklist.')}</p>
      <p className="pair-count" aria-live="polite">{needed.length
        ? tr(`${n.format(needed.length)} قلم برای خرید`,`${n.format(needed.length)} ${needed.length === 1 ? 'item' : 'items'} to buy`) : ready}</p>
      {fallback === printable && <textarea readOnly aria-label={tr('متن برنامه','Plan text')} value={printable} rows={8} onFocus={e=>e.target.select()}/>}
      <ul className="pair-list">{rows.map(row => {
        const done = checked[row.id] ?? row.have;
        const listed = shoppingKeys.has(productKey(row.fa)) || shoppingKeys.has(productKey(row.en));
        return <li key={row.id}>
          <label><input type="checkbox" checked={done} onChange={e => setChecked({...checked,[row.id]:e.target.checked})}/>
            <span>{row[language]}{row.low && <small>{tr('رو به اتمام', 'Running low')}</small>}</span>
          </label>
          <span>{amount(row)}</span>
          {addToList && !done && (listed ? <small>{tr('در فهرست','Listed')}</small> :
            <button className="pair-add" aria-label={tr('افزودن به خرید ','Add to shopping list ')+row[language]} onClick={()=>void addToList(row[language])}><Plus size={16}/></button>)}
        </li>;
      })}</ul>
      {state && <a className="pair-out" target="_blank" rel="noopener noreferrer" href="/plan/">{tr('باز کردن برنامه‌ریز عمومی بدون اطلاعات خانه','Open the public planner without household data')} <ArrowUpRight size={15}/></a>}
    </>}
  </section>;
}
