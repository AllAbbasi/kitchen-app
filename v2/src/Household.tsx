import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CalendarDays, Check, Monitor, Pencil, PiggyBank, Plus, Trash2, WalletCards } from 'lucide-react';
import { billSummary, isBillList, markPaid } from '../household/bills.mjs';
import type { Bill } from '../household/bills.mjs';
import { t, locale, isEnglish } from './language';
import { formatChf, parseChf } from './item-display';
import { WorkbenchDialog } from './Pantry';
import './household.css';

const storageKey = 'kitchen.household.bills.v1';
const number = new Intl.NumberFormat(locale);
const date = new Intl.DateTimeFormat(locale, { calendar: 'gregory', dateStyle: 'medium', timeZone: 'UTC' });
const dateLabel = (iso: string) => date.format(new Date(iso + 'T12:00:00Z'));
const frequencies = {
  1: t('ماهانه', 'Monthly'), 3: t('هر سه ماه', 'Quarterly'),
  6: t('هر شش ماه', 'Every six months'), 12: t('سالانه', 'Yearly'),
};
const presets = [
  [t('اجاره', 'Rent'), 1], [t('حق بیمهٔ درمان', 'Health insurance'), 1],
  ['Serafe', 12], [t('کارت نیم‌بهای SBB', 'SBB Half Fare'), 12],
  [t('آب و برق', 'Utilities'), 3], [t('مالیات', 'Taxes'), 12],
] as const;
type Draft = Pick<Bill, 'name' | 'months'> & { bill?: Bill };
type Schedule = { bills: Bill[]; raw?: string | null };

function readSchedule(): Schedule {
  try {
    const raw = localStorage.getItem(storageKey);
    const bills = JSON.parse(raw ?? '[]');
    if (isBillList(bills)) return { bills, raw };
  } catch { /* Keep unreadable storage intact. */ }
  return { bills: [] };
}

function BillForm({ draft, today, save, close }: {
  draft: Draft; today: string; save: (bill: Bill) => void; close: () => void;
}) {
  const { bill } = draft;
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const due = String(form.get('due'));
    const name = String(form.get('name')).trim();
    const months = Number(form.get('months')) as Bill['months'];
    let cents = 0;
    try { cents = parseChf(String(form.get('amount'))); } catch { /* Show a localised message below. */ }
    if (!cents) return setError(t('مبلغ مثبت تا یک میلیون فرانک با حداکثر دو رقم اعشار وارد کن.', 'Enter a positive CHF amount up to 1 million with at most two decimals.'));
    const day = due === bill?.due ? bill.day : Number(due.slice(-2));
    const id = bill?.id ?? crypto.randomUUID();
    const entry = { id, name, cents, months, due, day };
    if (!isBillList([entry])) return setError(t('نام و تاریخ سررسید را بررسی کن.', 'Check the bill name and due date.'));
    save(entry);
  }
  return (
    <WorkbenchDialog title={bill ? t('ویرایش قبض', 'Edit bill') : t('افزودن قبض', 'Add bill')} close={close} busy={false}>
      <form onSubmit={submit}>
        <div className="workbench-form-fields">
          <label><span>{t('نام قبض', 'Bill name')}</span><input name="name" dir="auto" required maxLength={100} defaultValue={draft.name} /></label>
          <label><span>{t('مبلغ هر پرداخت به فرانک', 'Amount per payment in CHF')}</span>
            <input name="amount" inputMode="decimal" required dir="ltr" maxLength={14} defaultValue={bill ? (bill.cents / 100).toFixed(2) : ''} />
          </label>
          <label><span>{t('دورهٔ پرداخت', 'Frequency')}</span>
            <select name="months" defaultValue={draft.months}>
              {Object.entries(frequencies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label><span>{t('سررسید بعدی (میلادی)', 'Next due date')}</span>
            <input type="date" name="due" required min="1700-01-01" max="2199-12-31" dir="ltr" defaultValue={bill?.due ?? today} />
          </label>
        </div>
        <p className="workbench-dialog-copy">{t('در ماه‌های کوتاه، سررسید به آخرین روز همان ماه می‌افتد.', 'If a month is too short, the bill falls on its last day.')}</p>
        {error && <p className="workbench-dialog-error" role="alert">{error}</p>}
        <div className="workbench-dialog-actions">
          <button type="button" className="workbench-button workbench-button--quiet" onClick={close}>{t('انصراف', 'Cancel')}</button>
          <button type="submit" className="workbench-button workbench-button--primary">{t('ذخیرهٔ قبض', 'Save bill')}</button>
        </div>
      </form>
    </WorkbenchDialog>
  );
}

export function Household({ today }: { today: string }) {
  const [{ bills, raw }, setSchedule] = useState(readSchedule);
  const [draft, setDraft] = useState<Draft>();
  const [remove, setRemove] = useState<Bill>();
  const [undo, setUndo] = useState<Bill>();
  const [message, setMessage] = useState('');
  const { rows, monthlyCents, reserveCents, dueCents, lateCents } = billSummary(bills, today);

  function refresh() {
    setSchedule(readSchedule());
    setDraft(undefined);
    setRemove(undefined);
    setUndo(undefined);
    setMessage(t('فهرست در پنجرهٔ دیگری تغییر کرد. آخرین تغییرات را بررسی کن.', 'Bills changed in another window. Review the latest schedule.'));
  }
  useEffect(() => {
    if (raw === undefined) return;
    function sync(event: StorageEvent) { if (event.key === storageKey || event.key === null) refresh(); }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [raw]);

  function update(next: Bill[], text: string, paid?: Bill) {
    let saved;
    if (raw !== undefined) {
      try {
        if (localStorage.getItem(storageKey) !== raw) return refresh();
        const value = JSON.stringify(next);
        localStorage.setItem(storageKey, value);
        saved = value;
      } catch { /* Continue in memory with a persistent warning. */ }
    }
    setSchedule({ bills: next, raw: saved });
    setDraft(undefined);
    setRemove(undefined);
    setUndo(paid);
    setMessage(text);
  }
  function replace(entry: Bill) {
    return bills.map(bill => bill.id === entry.id ? entry : bill);
  }

  return (
    <section className="workbench household" aria-labelledby="household-heading" dir={isEnglish ? 'ltr' : 'rtl'}>
      <header className="workbench-heading">
        <div>
          <h1 id="household-heading">{t('قبض‌های خانه', 'Household bills')}</h1>
          <p>{t('سررسیدها را ببین و برای پرداخت‌های بزرگ‌تر هر ماه کنار بگذار.', 'Track due dates and set money aside for larger bills.')}</p>
        </div>
        <button type="button" className="workbench-button workbench-button--primary" onClick={() => setDraft({ name: '', months: 1 })}>
          <Plus size={18} aria-hidden="true" />{t('افزودن قبض', 'Add bill')}
        </button>
      </header>
      <div className="household-totals">
        <div><WalletCards aria-hidden="true" /><span>{t('بودجهٔ ماهانهٔ قبض‌ها', 'Monthly bill budget')}</span>
          <strong><bdi>{formatChf(monthlyCents)}</bdi></strong><small>{t('پرداخت‌های ماهانه و پس‌انداز لازم', 'Monthly payments plus reserves')}</small></div>
        <div><PiggyBank aria-hidden="true" /><span>{t('پس‌انداز ماهانه', 'Set aside each month')}</span>
          <strong><bdi>{formatChf(reserveCents)}</bdi></strong><small>{t('برای قبض‌های غیرماهانه در یک دورهٔ کامل', 'For non-monthly bills over a full cycle')}</small></div>
        <div><CalendarDays aria-hidden="true" /><span>{t('سررسید ۳۰ روز آینده', 'Due in the next 30 days')}</span>
          <strong><bdi>{formatChf(dueCents)}</bdi></strong><small>{t('شامل امروز و بدون معوقه‌ها', 'Includes today, excludes overdue bills')}</small></div>
      </div>
      {lateCents > 0 && <p className="household-late">{t('جمع معوقه‌ها', 'Total overdue')} <bdi>{formatChf(lateCents)}</bdi></p>}
      <div className="household-note" role={raw === undefined ? 'alert' : undefined}>
        <Monitor size={17} aria-hidden="true" />
        {raw === undefined
          ? t('ذخیره‌سازی مرورگر در دسترس نیست. اگر از این صفحه خارج شوی تغییرات از دست می‌روند.', 'Browser storage is unavailable. Changes will be lost when you leave this page.')
          : t('فقط در همین مرورگر ذخیره می‌شود. با پاک کردن داده‌های سایت، قبض‌ها هم پاک می‌شوند.', 'Saved only in this browser. Clearing site data removes these bills.')}
      </div>
      <div className="household-list">
        <h2>{t('برنامهٔ پرداخت', 'Payment schedule')}</h2>
        <p>{t('«پرداخت شد» فقط سررسید را یک دوره جلو می‌برد. پولی جابه‌جا یا هزینه‌ای ثبت نمی‌شود.', 'Mark paid advances one due date. It does not send money or add an expense.')}</p>
        <div className="household-feedback" role="status">
          {message}
          {undo && <button type="button" className="button" onClick={() => update(replace(undo), t('سررسید قبلی برگشت.', 'Previous due date restored.'))}>{t('برگرداندن', 'Undo')}</button>}
        </div>
        {rows.length > 0 && <ul role="list">
          {rows.map(({ bill, reserve, late, upcoming }) => (
            <li key={bill.id}>
              <div>
                <strong><bdi>{bill.name}</bdi></strong>
                <p className={late ? 'is-late' : upcoming.length ? 'is-soon' : ''}>
                  <time dateTime={bill.due}>{dateLabel(bill.due)}</time>
                  {late > 0 ? t(` · ${number.format(late)} پرداخت معوق`, ` · ${late} overdue`)
                    : bill.due === today ? t(' · امروز', ' · Today') : upcoming.length > 0 && t(' · نزدیک', ' · Due soon')}
                </p>
                {upcoming.filter(due => due !== bill.due).map(due => <p key={due}>
                  {t('سررسید دیگر', 'Also due')} <time dateTime={due}>{dateLabel(due)}</time>
                </p>)}
              </div>
              <div>
                <strong><bdi>{formatChf(bill.cents)}</bdi></strong> · {frequencies[bill.months]}
                {reserve > 0 && <p>{t('پس‌انداز ماهانه', 'Monthly reserve')} <bdi>{formatChf(reserve)}</bdi></p>}
              </div>
              <div className="household-actions">
                <button type="button" className="workbench-button workbench-button--quiet"
                  aria-label={t(`پرداخت شد، ${bill.name}`, `Mark paid, ${bill.name}`)} onClick={() => {
                    const paid = markPaid(bill);
                    update(replace(paid), t(`سررسید بعدی ${bill.name} در ${dateLabel(paid.due)} است.`, `${bill.name} is next due on ${dateLabel(paid.due)}.`), bill);
                  }}><Check size={16} aria-hidden="true" />{t('پرداخت شد', 'Mark paid')}</button>
                <button type="button" className="icon-button" aria-label={t(`ویرایش ${bill.name}`, `Edit ${bill.name}`)}
                  onClick={() => setDraft({ name: bill.name, months: bill.months, bill })}><Pencil size={17} aria-hidden="true" /></button>
                <button type="button" className="icon-button" aria-label={t(`حذف ${bill.name}`, `Delete ${bill.name}`)}
                  onClick={() => setRemove(bill)}><Trash2 size={17} aria-hidden="true" /></button>
              </div>
            </li>
          ))}
        </ul>}
        <div className="household-presets">
          <h3>{t('افزودن سریع', 'Quick add')}</h3>
          {presets.map(([name, months]) => <button type="button" key={name} className="workbench-button workbench-button--quiet"
            onClick={() => setDraft({ name, months })}><Plus size={15} aria-hidden="true" />{name}</button>)}
        </div>
      </div>
      {draft && <BillForm draft={draft} today={today} close={() => setDraft(undefined)}
        save={entry => update(draft.bill ? replace(entry) : [...bills, entry], t('برنامه به‌روز شد.', 'Schedule updated.'))} />}
      {remove && <WorkbenchDialog title={t('حذف قبض', 'Delete bill')} close={() => setRemove(undefined)} busy={false}>
        <p>{t('این قبض و تمام سررسیدهای آینده‌اش حذف شوند؟', 'Delete this bill and all its future due dates?')} <bdi>{remove.name}</bdi></p>
        <div className="workbench-dialog-actions">
          <button type="button" className="workbench-button workbench-button--quiet" onClick={() => setRemove(undefined)}>{t('انصراف', 'Cancel')}</button>
          <button type="button" className="workbench-button workbench-button--danger" onClick={() => update(bills.filter(b => b.id !== remove.id), t('قبض حذف شد.', 'Bill deleted.'))}>{t('حذف قبض', 'Delete bill')}</button>
        </div>
      </WorkbenchDialog>}
    </section>
  );
}
