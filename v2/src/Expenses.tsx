import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  CalendarDays, ChevronDown, CircleAlert, ListChecks, Pencil, Plus, ReceiptText,
  Search, ShoppingBasket, Tags, Trash2, WalletCards, X,
} from 'lucide-react';
import { request } from './api';
import { identifyProduct } from '../catalogue/items.mjs';
import { isEnglish, label, locale, productLabel, t } from './language';
import type { Expense, ExpenseLedger, Mutate, PriceReport } from './types';
import './expenses.css';

const gregorianLocale = `${locale}-u-ca-gregory`;
const moneyFormat = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numberFormat = new Intl.NumberFormat(locale);
const monthFormat = new Intl.DateTimeFormat(gregorianLocale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateFormat = new Intl.DateTimeFormat(gregorianLocale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const priceDateFormat = new Intl.DateTimeFormat(gregorianLocale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const defaultCategories = ['خوراک', 'شخصی', 'خانه — مصرفی', 'خانه — غیرمصرفی', 'بهداشت', 'برگشتی'];
const maxAmountCents = 100_000_000;

function monthLabel(month: string) {
  return monthFormat.format(new Date(`${month}-01T12:00:00Z`));
}

function dateLabel(date: string, format = dateFormat) {
  const value = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(value.getTime()) ? date : format.format(value);
}

function latinDigits(value: string) {
  return value.replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 0x0f));
}

function asCents(value: string) {
  const normalized = latinDigits(value.trim()).replace('−', '-').replace(/[٫,]/g, '.');
  const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!parts) return null;
  const [, negative, francs, cents = ''] = parts;
  const amount = Number(francs) * 100 + Number(cents.padEnd(2, '0'));
  return amount > 0 && amount <= maxAmountCents ? amount * (negative ? -1 : 1) : null;
}

function normalize(value: string) {
  return latinDigits(value.toLowerCase()).replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\s]+/g, ' ').trim();
}

function localDay() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function Money({ cents }: { cents: number }) {
  return <bdi className="expense-money" dir="ltr"><span>{moneyFormat.format(cents / 100)}</span> <small>CHF</small></bdi>;
}

function ExpensesDialog({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  return (
    <dialog
      ref={dialog} className="expense-dialog" dir={isEnglish ? 'ltr' : 'rtl'} aria-labelledby="expense-dialog-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }}
    >
      <div className="expense-dialog-content">
        <header>
          <h2 id="expense-dialog-title">{title}</h2>
          <button type="button" className="expense-icon-button" disabled={busy} onClick={onClose} aria-label={t('بستن', 'Close')}><X size={20} aria-hidden="true" /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

// Entries use a stable category and store even when the editor displays a translated label.
function storedValue(value: string, original: string | undefined, choices: string[]) {
  const clean = value.trim();
  if (original && label(original) === clean) return original;
  return choices.find(choice => label(choice) === clean) ?? clean;
}

function expenseName(value: string) {
  const split = value.indexOf(' — ');
  const name = split === -1 ? value : value.slice(0, split);
  // A legacy receipt may include the brand, size or variant in its name.
  // Keep the complete wording when replacing it would discard those details.
  if (identifyProduct(name).details) return value;
  return productLabel(name) + value.slice(name.length);
}

function ExpenseEditor({ entry, date, categories, stores, mutate, onClose, onSaved }: {
  entry: Expense | null;
  date: string;
  categories: string[];
  stores: string[];
  mutate: Mutate;
  onClose: () => void;
  onSaved: (month: string) => void;
}) {
  const [form, setForm] = useState(() => ({
    item: entry?.item ?? '', store: entry ? label(entry.store) : '', category: label(entry?.category ?? 'خوراک'),
    date: entry?.date ?? date, amount: entry ? (entry.amountCents / 100).toFixed(2) : '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const amountInput = useRef<HTMLInputElement>(null);

  function setField(key: keyof typeof form, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }));
    if (error) setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const amountCents = asCents(form.amount);
    if (amountCents === null) {
      setError(t('مبلغی غیر از صفر تا یک میلیون فرانک با حداکثر دو رقم اعشار وارد کنید.', 'Enter a non-zero amount up to CHF 1,000,000 with at most two decimal places.'));
      amountInput.current?.focus();
      return;
    }
    const item = form.item.trim();
    const store = storedValue(form.store, entry?.store, stores);
    const category = storedValue(form.category, entry?.category, categories);
    if (!item || !store || !category) {
      setError(t('نام خرید، فروشگاه و دسته را وارد کنید.', 'Enter the item, store and category.'));
      return;
    }
    const fields = { item, store, category, date: form.date, amountCents };
    saving.current = true;
    setBusy(true);
    try {
      const success = await mutate(entry ? { op: 'expense.update', id: entry.id, ...fields } : { op: 'expense.add', ...fields });
      if (success) onSaved(fields.date.slice(0, 7));
      else setError(t('ذخیرهٔ هزینه ممکن نشد. دوباره تلاش کنید.', 'Could not save the expense. Try again.'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <ExpensesDialog title={entry ? t('ویرایش هزینه', 'Edit expense') : t('ثبت هزینه', 'Add expense')} busy={busy} onClose={onClose}>
      <form className="expense-form" onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>{t('نام خرید', 'Item')}<input value={form.item} onChange={(event) => setField('item', event.target.value)} placeholder={t('مثلاً سبزیجات هفتگی', 'e.g. Weekly vegetables')} maxLength={200} dir="auto" required autoFocus /></label>
          <div className="expense-form-row">
            <label>{t('فروشگاه', 'Store')}<input value={form.store} onChange={(event) => setField('store', event.target.value)} placeholder={t('مثلاً میگروس', 'e.g. Migros')} list="expense-stores" maxLength={100} dir="auto" required /></label>
            <label>{t('دسته', 'Category')}<input value={form.category} onChange={(event) => setField('category', event.target.value)} list="expense-categories" maxLength={100} dir="auto" required /></label>
          </div>
          <div className="expense-form-row">
            <label>{t('تاریخ میلادی', 'Purchase date')}<input type="date" min="1700-01-01" max="2199-12-31" value={form.date} onChange={(event) => setField('date', event.target.value)} required /></label>
            <label>
              {t('مبلغ', 'Amount')}
              <span className="expense-amount-input"><span>CHF</span><input type="text" inputMode="decimal" dir="ltr" ref={amountInput} value={form.amount} onChange={(event) => setField('amount', event.target.value)} placeholder="12.50" required /></span>
            </label>
          </div>
          <p className="expense-form-hint">{t('برای برگشت وجه، مبلغ را با علامت منفی وارد کنید.', 'Use a negative amount for a refund.')}</p>
          <datalist id="expense-stores">{stores.map((store) => <option value={label(store)} key={store} />)}</datalist>
          <datalist id="expense-categories">{categories.map((category) => <option value={label(category)} key={category} />)}</datalist>
        </fieldset>
        {error && <p className="expense-form-error" role="alert">{error}</p>}
        <footer className="expense-dialog-actions">
          <button type="submit" className="expense-primary" disabled={busy}>{busy ? t('در حال ذخیره…', 'Saving…') : t('ذخیرهٔ هزینه', 'Save expense')}</button>
          <button type="button" className="expense-secondary" disabled={busy} onClick={onClose}>{t('انصراف', 'Cancel')}</button>
        </footer>
      </form>
    </ExpensesDialog>
  );
}

function RemoveExpense({ entry, mutate, onSaved, onClose }: { entry: Expense; mutate: Mutate; onSaved: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const removing = useRef(false);

  async function remove() {
    if (removing.current) return;
    removing.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (await mutate({ op: 'expense.remove', id: entry.id })) onSaved();
      else setFailed(true);
    } finally {
      removing.current = false;
      setBusy(false);
    }
  }

  return (
    <ExpensesDialog title={t('حذف هزینه', 'Delete expense')} busy={busy} onClose={onClose}>
      <p className="expense-delete-description">{isEnglish
        ? <>Delete <bdi>{expenseName(entry.item)}</bdi> for <Money cents={entry.amountCents} /> from expenses?</>
        : <>«<bdi>{expenseName(entry.item)}</bdi>» به مبلغ <Money cents={entry.amountCents} /> از دفتر هزینه‌ها حذف شود؟</>}</p>
      {failed && <p className="expense-form-error" role="alert">{t('هزینه حذف نشد. دوباره تلاش کنید.', 'Could not delete the expense. Try again.')}</p>}
      <footer className="expense-dialog-actions">
        <button type="button" className="expense-primary expense-danger" disabled={busy} onClick={remove}><Trash2 size={16} aria-hidden="true" />{busy ? t('در حال حذف…', 'Deleting…') : t('حذف هزینه', 'Delete expense')}</button>
        <button type="button" className="expense-secondary" disabled={busy} onClick={onClose} autoFocus>{t('انصراف', 'Cancel')}</button>
      </footer>
    </ExpensesDialog>
  );
}

function categoryTotals(transactions: Expense[]) {
  const categories = new Map<string, number>();
  for (const { category, amountCents } of transactions) {
    categories.set(category, (categories.get(category) ?? 0) + amountCents);
  }
  return [...categories].sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]));
}

function MonthlyBudget({ ledger, total, mutate, onSaved }: {
  ledger: ExpenseLedger; total: number; mutate: Mutate; onSaved: () => void;
}) {
  const budget = ledger.budgetCents;
  const left = budget == null ? 0 : budget - total;
  const [editing, setEditing] = useState(false);
  const [limit, setLimit] = useState(budget == null ? '' : (budget / 100).toFixed(2));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  async function save(cents: number | null) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      if (await mutate({ op: 'expense.budget', month: ledger.month, limitCents: cents })) {
        setEditing(false);
        onSaved();
      } else {
        setError(t('بودجه ذخیره نشد. دوباره تلاش کنید.', 'Could not save the budget. Try again.'));
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = asCents(limit);
    if (cents === null || cents < 0) {
      setError(t('یک مبلغ مثبت به فرانک وارد کنید.', 'Enter a positive amount in CHF.'));
      return;
    }
    void save(cents);
  }

  return (
    <div className="expenses-budget">
      {budget != null && (
        <>
          <div className="expenses-budget-line"><span>{t('بودجهٔ ماه', 'Monthly budget')}</span><Money cents={budget} /></div>
          <progress aria-label={t('سهم هزینه از بودجهٔ ماه', 'Monthly budget used')} value={Math.max(0, Math.min(total, budget))} max={budget} />
          <div className="expenses-budget-line"><span>{left >= 0 ? t('ماندهٔ بودجه', 'Remaining budget') : t('بیشتر از بودجه', 'Over budget')}</span><Money cents={Math.abs(left)} /></div>
        </>
      )}
      {editing ? (
        <form className="expenses-budget-form" onSubmit={submit}>
          <input aria-label={t('بودجهٔ ماه به فرانک', 'Monthly budget in CHF')} dir="ltr" inputMode="decimal" placeholder="CHF" required maxLength={12}
            value={limit} disabled={busy} onChange={event => { setLimit(event.target.value); setError(''); }} />
          <button type="submit" disabled={busy} className="expense-secondary">{t('ذخیره', 'Save')}</button>
          <button type="button" disabled={busy} className="expense-secondary" onClick={() => setEditing(false)}>{t('انصراف', 'Cancel')}</button>
          {budget != null && <button type="button" disabled={busy} className="expense-secondary" onClick={() => void save(null)}>{t('حذف بودجه', 'Remove budget')}</button>}
          {error && <p className="expense-form-error" role="alert">{error}</p>}
        </form>
      ) : (
        <button type="button" className="expenses-budget-edit" onClick={() => {
          setLimit(budget == null ? '' : (budget / 100).toFixed(2));
          setError('');
          setEditing(true);
        }}>{budget == null ? t('تعیین بودجهٔ ماه', 'Set monthly budget') : t('ویرایش بودجهٔ ماه', 'Edit monthly budget')}</button>
      )}
    </div>
  );
}

function ExpenseSummary({ ledger, mutate, onSaved }: { ledger: ExpenseLedger; mutate: Mutate; onSaved: () => void }) {
  const categories = categoryTotals(ledger.transactions);
  const total = categories.reduce((sum, [, value]) => sum + value, 0);
  const largestCategory = Math.abs(categories[0]?.[1] ?? 0) || 1;
  return (
    <div className="expenses-summary">
      <section className="expenses-total" aria-labelledby="expenses-total-title">
        <div>
          <div className="expenses-total-icon"><WalletCards size={22} aria-hidden="true" /></div>
          <h2 id="expenses-total-title">{t('خالص تراکنش‌های ماه', 'Net spending this month')}</h2>
          <div className="expenses-total-amount"><Money cents={total} /></div>
        </div>
        <div className="expenses-total-count"><ListChecks size={17} aria-hidden="true" /> {numberFormat.format(ledger.transactions.length)} {t('تراکنش', ledger.transactions.length === 1 ? 'transaction' : 'transactions')}</div>
        <MonthlyBudget key={ledger.month} ledger={ledger} total={total} mutate={mutate} onSaved={onSaved} />
      </section>
      <section className="expenses-breakdown" aria-labelledby="expenses-breakdown-title">
        <h2 id="expenses-breakdown-title"><ShoppingBasket size={19} aria-hidden="true" /> {t('هزینه به تفکیک دسته', 'Spending by category')}</h2>
        {categories.length ? (
          <ul className="expenses-bars" role="list">
            {categories.map(([category, cents]) => (
              <li key={category}>
                <div><span>{label(category)}</span><Money cents={cents} /></div>
                <span className="expenses-bar" aria-hidden="true"><span className={cents < 0 ? 'expenses-bar-return' : undefined} style={{ width: `${Math.abs(cents) / largestCategory * 100}%` }} /></span>
              </li>
            ))}
          </ul>
        ) : <p>{t('هزینه‌ای برای نمایش وجود ندارد.', 'No expenses to show.')}</p>}
      </section>
    </div>
  );
}

function PriceCard({ item }: { item: PriceReport['items'][number] }) {
  const unit = item.unit === 'kg' ? t('کیلوگرم', 'kg') : item.unit === 'l' ? t('لیتر', 'litre') : null;
  // Only measured items are ranked by median. Other rows are ordered by recency.
  const [first, second] = item.stores;
  const gap = unit && second ? second.medianCents - first.medianCents : null;
  return (
    <div className="expenses-price-item">
      <h3 dir="auto">{expenseName(item.label)}</h3>
      <p>
        {unit ? t(`قیمت هر ${unit}`, `Price per ${unit}`) : t('مبلغ ثبت‌شده · اندازهٔ خرید نامشخص', 'Amount paid · size unknown')}
        {!second && t(' · فقط یک فروشگاه', ' · One store only')}
      </p>
      {gap !== null && (
        <p className="expenses-price-gap">
          {gap === 0 ? (
            isEnglish
              ? <><bdi>{label(first.store)}</bdi> and <bdi>{label(second.store)}</bdi> shared the lowest median price.</>
              : <>کمترین میانهٔ قیمت در <bdi>{label(first.store)}</bdi> و <bdi>{label(second.store)}</bdi> برابر بود.</>
          ) : (
            isEnglish
              ? <>The median price per {unit} was <Money cents={gap} /> lower at <bdi>{label(first.store)}</bdi> than at <bdi>{label(second.store)}</bdi>.</>
              : <>میانهٔ قیمت هر {unit} در <bdi>{label(first.store)}</bdi> به‌اندازهٔ <Money cents={gap} /> کمتر از <bdi>{label(second.store)}</bdi> بود.</>
          )}
        </p>
      )}
      <ul role="list">
        {item.stores.map(store => (
          <li key={store.store}>
            <strong dir="auto">{label(store.store)}</strong>
            <Money cents={store.medianCents} />
            <small>
              {store.samples === 1 ? t('۱ ثبت', '1 purchase') : t(`میانهٔ ${numberFormat.format(store.samples)} ثبت`, `Median of ${numberFormat.format(store.samples)} purchases`)} ·{' '}
              {store.samples > 1 && <>{t('آخرین قیمت', 'Last paid')} <Money cents={store.lastCents} /> {t('در', 'on')} </>}
              <time dateTime={store.lastDate}>{dateLabel(store.lastDate, priceDateFormat)}</time>
            </small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StorePrices({ version }: { version: string }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<{ key: string; value?: PriceReport }>();
  const key = JSON.stringify([version, search, refresh]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request<PriceReport>(`/api/prices?q=${encodeURIComponent(search)}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setData({ key, value }); })
      .catch(() => { if (!controller.signal.aborted) setData({ key }); });
    return () => controller.abort();
  }, [open, key, search]);

  const report = key === data?.key ? data.value : undefined;
  return (
    <details className="expenses-prices" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary><Tags size={19} aria-hidden="true" /> {t('مقایسهٔ قیمت‌ها', 'Where was it cheaper?')} <ChevronDown size={16} aria-hidden="true" /></summary>
      {open && <div className="expenses-price-content">
        <form className="expenses-price-search" onSubmit={event => { event.preventDefault(); setSearch(input.trim()); setRefresh(value => value + 1); }}>
          <label className="expenses-search"><Search size={18} aria-hidden="true" />
            <input type="search" aria-label={t('نام کالا برای بررسی قیمت', 'Product to compare')} placeholder={t('مثلاً سیب‌زمینی', 'e.g. Potatoes')} value={input}
              maxLength={120} dir="auto" onChange={event => setInput(event.target.value)} />
          </label>
          <button type="submit" className="expense-secondary">{t('جست‌وجو', 'Search')}</button>
        </form>
        {key !== data?.key ? <p role="status">{t('در حال بارگیری قیمت‌ها…', 'Loading prices…')}</p> : !report ? (
          <p role="alert">{t('قیمت‌ها بارگیری نشدند. دوباره جست‌وجو کنید.', 'Could not load prices. Try searching again.')}</p>
        ) : report.items.length ? (
          <>
            <p role="status">
              {numberFormat.format(report.items.length)} {t('کالا در این فهرست', report.items.length === 1 ? 'item' : 'items')}
              {!search && report.items.every(item => item.stores.length === 1) &&
                t(' · هنوز کالایی از دو فروشگاه خریده نشده است.', ' · Nothing bought at two stores yet.')}
            </p>
            <div className="expenses-price-results">
              {report.items.map(item => <PriceCard item={item} key={item.id} />)}
            </div>
          </>
        ) : (
          <p role="status">{search ? t('قیمتی برای این کالا ثبت نشده است.', 'No prices recorded for this item.') : t('برای دیدن قیمت‌های ثبت‌شده نام یک کالا را جست‌وجو کنید.', 'Search for an item to see its recorded prices.')}</p>
        )}
        {report?.capped && <p>{t('نمایش بر اساس ۲٬۵۰۰ ثبت اخیر است.', 'Based on the latest 2,500 purchases.')}</p>}
      </div>}
    </details>
  );
}

export function Expenses({ mutate, today, purchasesVersion }: { mutate: Mutate; today?: string; purchasesVersion: number }) {
  const [month, setMonth] = useState<string>();
  const [ledger, setLedger] = useState<ExpenseLedger | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [editor, setEditor] = useState<{ entry: Expense | null } | null>(null);
  const [removal, setRemoval] = useState<Expense | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const resource = month ? `/api/expenses?month=${encodeURIComponent(month)}` : '/api/expenses';
    request<ExpenseLedger>(resource, { signal: controller.signal })
      .then((value) => {
        if (controller.signal.aborted) return;
        setLedger(value);
        setReady(true);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError(t('دفتر هزینه‌ها بارگیری نشد.', 'Could not load expenses.'));
        setReady(true);
      });
    return () => controller.abort();
  }, [month, purchasesVersion, reload]);

  function pickMonth(selection?: string) {
    setError('');
    setReady(false);
    if (selection !== undefined) setMonth(selection);
    setReload((value) => value + 1);
  }

  const monthOptions = useMemo(() => [...new Set([...(ledger?.months ?? []), ...(ledger ? [ledger.month] : []), ...(month ? [month] : [])])].sort().reverse(), [ledger, month]);
  const categories = useMemo(() => [...new Set([...defaultCategories, ...(ledger?.transactions.map((entry) => entry.category) ?? [])])], [ledger]);
  const availableCategories = useMemo(() => [...new Set(ledger?.transactions.map((entry) => entry.category))].sort((a, b) => label(a).localeCompare(label(b), locale)), [ledger]);
  const stores = useMemo(() => [...new Set(ledger?.transactions.map((entry) => entry.store))].sort((a, b) => label(a).localeCompare(label(b), locale)), [ledger]);
  const filtered = useMemo(() => {
    const words = normalize(query).split(' ').filter(Boolean);
    return (ledger?.transactions ?? []).filter((entry) => {
      if (categoryFilter && entry.category !== categoryFilter) return false;
      if (!words.length) return true;
      const value = normalize(`${entry.item} ${entry.store} ${entry.category} ${expenseName(entry.item)} ${label(entry.store)} ${label(entry.category)} ${entry.date} ${(entry.amountCents / 100).toFixed(2)}`);
      return words.every((word) => value.includes(word));
    }).sort((left, right) => right.date.localeCompare(left.date) || right.id - left.id);
  }, [ledger, query, categoryFilter]);
  const date = ledger?.today ?? today ?? localDay();
  const selectedMonth = month ?? ledger?.month;
  const entryDate = selectedMonth && selectedMonth !== date.slice(0, 7) ? `${selectedMonth}-01` : date;

  return (
    <section className="expenses-page" dir={isEnglish ? 'ltr' : 'rtl'} aria-labelledby="expenses-title">
      <header className="expenses-heading">
        <div><h1 id="expenses-title">{t('هزینه‌ها', 'Expenses')}</h1></div>
        <button type="button" className="expense-primary" onClick={() => setEditor({ entry: null })}><Plus size={20} aria-hidden="true" /> {t('ثبت هزینه', 'Add expense')}</button>
      </header>
      {monthOptions.length > 0 && (
        <label className="expenses-month">
          <CalendarDays size={19} aria-hidden="true" />
          <select aria-label={t('ماه هزینه‌ها', 'Expense month')} value={month ?? ledger?.month ?? ''} onChange={(event) => { setQuery(''); setCategoryFilter(''); pickMonth(event.target.value); }}>
            {monthOptions.map((option) => <option key={option} value={option}>{monthLabel(option)}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden="true" />
        </label>
      )}
      {error ? (
        <div className="expenses-empty" role="alert"><CircleAlert size={23} aria-hidden="true" /><p>{error}</p><button type="button" className="expense-secondary" onClick={() => pickMonth()}>{t('تلاش دوباره', 'Try again')}</button></div>
      ) : !ready || !ledger ? <p className="expenses-loading" role="status">{t('در حال بارگیری هزینه‌ها…', 'Loading expenses…')}</p> : (
        <>
          <ExpenseSummary ledger={ledger} mutate={mutate} onSaved={() => pickMonth()} />
          <StorePrices version={`${purchasesVersion}:${reload}`} />
          <section className="expenses-ledger" aria-labelledby="expense-ledger-title">
            <header>
              <div><h2 id="expense-ledger-title"><ReceiptText size={21} aria-hidden="true" /> {t('تراکنش‌ها', 'Transactions')}</h2><p role="status">{numberFormat.format(filtered.length)} {t('مورد', filtered.length === 1 ? 'result' : 'results')}</p></div>
              <div className="expenses-filters">
                <label className="expenses-search"><Search size={19} aria-hidden="true" /><input type="search" aria-label={t('جست‌وجوی تراکنش‌ها', 'Search transactions')} placeholder={t('نام خرید، دسته یا فروشگاه', 'Item, category or store')} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
                {availableCategories.length > 0 && (
                  <label className="expenses-category-filter">
                    <select aria-label={t('دستهٔ هزینه', 'Expense category')} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                      <option value="">{t('همهٔ دسته‌ها', 'All categories')}</option>
                      {availableCategories.map((category) => <option value={category} key={category}>{label(category)}</option>)}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </label>
                )}
              </div>
            </header>
            {filtered.length ? (
              <table className="expenses-table">
                <thead><tr><th scope="col">{t('نام خرید', 'Item')}</th><th className="expenses-table-detail" scope="col">{t('فروشگاه', 'Store')}</th><th className="expenses-table-detail" scope="col">{t('دسته', 'Category')}</th><th scope="col">{t('تاریخ', 'Date')}</th><th scope="col">{t('مبلغ', 'Amount')}</th><th scope="col"><span className="expense-sr-only">{t('اقدام‌ها', 'Actions')}</span></th></tr></thead>
                <tbody>
                  {filtered.map((entry) => (
                    <tr key={entry.id}>
                      <th scope="row"><span dir="auto">{expenseName(entry.item)}</span><small className="expenses-mobile-detail"><bdi>{label(entry.store)}</bdi> · <bdi>{label(entry.category)}</bdi></small></th>
                      <td className="expenses-table-detail" dir="auto">{label(entry.store)}</td>
                      <td className="expenses-table-detail"><span className="expenses-table-tag" dir="auto">{label(entry.category)}</span></td>
                      <td><time dateTime={entry.date}>{dateLabel(entry.date)}</time></td>
                      <td className={entry.amountCents < 0 ? 'expense-negative' : ''}><Money cents={entry.amountCents} /></td>
                      <td>
                        <div className="expenses-table-actions">
                          <button type="button" className="expense-icon-button" title={t('ویرایش', 'Edit')} aria-label={`${t('ویرایش', 'Edit')} ${expenseName(entry.item)}`} onClick={() => setEditor({ entry })}><Pencil size={16} aria-hidden="true" /></button>
                          <button type="button" className="expense-icon-button expense-remove-button" title={t('حذف', 'Delete')} aria-label={`${t('حذف', 'Delete')} ${expenseName(entry.item)}`} onClick={() => setRemoval(entry)}><Trash2 size={16} aria-hidden="true" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="expenses-empty">
                {query || categoryFilter ? <Search size={23} aria-hidden="true" /> : <ReceiptText size={23} aria-hidden="true" />}
                <p>{query || categoryFilter ? t('تراکنشی با این فیلترها پیدا نشد.', 'No transactions match these filters.') : t('هنوز برای این ماه هزینه‌ای ثبت نشده است.', 'No expenses recorded this month.')}</p>
                {(query || categoryFilter) && <button type="button" className="expense-secondary" onClick={() => { setQuery(''); setCategoryFilter(''); }}>{t('پاک کردن فیلترها', 'Clear filters')}</button>}
              </div>
            )}
          </section>
        </>
      )}
      {editor && <ExpenseEditor entry={editor.entry} date={entryDate} categories={categories} stores={stores} mutate={mutate} onClose={() => setEditor(null)} onSaved={(selection) => { setEditor(null); setQuery(''); setCategoryFilter(''); pickMonth(selection); }} />}
      {removal && <RemoveExpense entry={removal} mutate={mutate} onClose={() => setRemoval(null)} onSaved={() => { setRemoval(null); pickMonth(ledger?.month); }} />}
    </section>
  );
}
