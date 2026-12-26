import { Camera, Check, Copy, FileJson, Plus, ReceiptText, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { identifyProduct, mergeDetails } from '../catalogue/items.mjs';
import { receiptPrompt } from './receipt-prompt';
import { WorkbenchDialog } from './Pantry';
import { ReceiptPhoto, ReceiptScan } from './ReceiptScan';
import { request } from './api';
import { isEnglish, itemLanguage, label, locale, message, productLabel, t } from './language';
import { maxBatchBytes, maxPurchaseItems as maxItems, operationBody, prepareReceipts } from '../purchases/input.mjs';
import { combineItemDetails, formatChf } from './item-display';
import type { Purchase, PurchasedLine, PurchaseResult, ReceiptDraft } from './types';
import type { TelegramPhoto } from './TelegramInbox';
import './purchase-import.css';

type DraftLine = {
  key: number;
  name: string;
  details: string;
  brand: string;
  quantity: string;
  amount: string;
  section: string;
  pantry?: boolean;
  source?: string;
};
type Mode = 'manual' | 'json' | 'scan';

const numbers = new Intl.NumberFormat(locale);
const receiptDate = new Intl.DateTimeFormat(`${locale}-u-ca-gregory`, {
  dateStyle: 'medium', timeZone: 'UTC',
});
const currentDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' });
const emptyLine = (key: number): DraftLine => ({ key, name: '', details: '', brand: '', quantity: '', amount: '', section: '' });

function restocks(line: PurchasedLine) {
  return line.pantry ?? (line.amountCents ?? 0) >= 0;
}

function restocksDraft(line: DraftLine) {
  return !/^[−-]/.test(line.amount.trimStart()) && (line.pantry ?? true);
}

function totalCents(purchase: Purchase) {
  return purchase.items.reduce((sum, item) => sum + (item.amountCents ?? 0), 0);
}

function PurchasePreview({ purchase, onDate, locked, saved }: {
  purchase: Purchase;
  onDate?: (date: string) => void;
  locked: boolean;
  saved?: PurchaseResult;
}) {
  const { store, date, items } = purchase;
  const parsedDate = new Date(date);
  return (
    <section aria-label={label(store)}>
      <div className="purchase-import-summary">
        <span><bdi>{label(store)}</bdi>{date && <> · <time dateTime={date}>{Number.isNaN(parsedDate.getTime()) ? date : receiptDate.format(parsedDate)}</time></>}</span>
        <strong>{numbers.format(items.length)} {t('قلم', items.length === 1 ? 'item' : 'items')}{items.some(item => item.amountCents !== undefined) &&
          <> · <bdi>{formatChf(totalCents(purchase))}</bdi></>}</strong>
        {saved && <span>{saved.duplicate ? t('قبلاً ثبت شده', 'Already saved') : t('ثبت شد', 'Saved')}</span>}
      </div>
      {onDate && (
        <div className="workbench-form-fields">
          <label>
            <span>{t('تاریخ خرید از', 'Purchase date at')} <bdi>{label(store)}</bdi></span>
            <input type="date" required min="1700-01-01" max="2199-12-31" value={date} disabled={locked}
              onChange={event => onDate(event.target.value)} />
          </label>
        </div>
      )}
      <ul className="purchase-import-items">
        {items.map((line, index) => {
          const identified = identifyProduct(line.name);
          const details = combineItemDetails(mergeDetails(identified.details, line.details, line.brand), line.quantity);
          return (
            <li key={index}>
              <span><strong dir="auto">{productLabel(identified.name)}</strong>{details && <small dir="auto">{details}</small>}</span>
              <span>
                {line.amountCents !== undefined && <bdi>{formatChf(line.amountCents)}</bdi>}
                <small>{restocks(line) ? (line.section ? label(line.section) : t('افزودن به موجودی', 'Add to pantry')) : t('ثبت بدون تغییر موجودی', 'Skip pantry')}</small>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function PurchaseImport({ onClose, onPurchaseImported, today, inventorySections = [], telegramPhoto, start = 'manual' }: {
  onClose: () => void;
  onPurchaseImported: () => Promise<void>;
  today?: string;
  inventorySections?: string[];
  telegramPhoto?: TelegramPhoto;
  start?: 'manual' | 'json';
}) {
  const [mode, setMode] = useState<Mode>(telegramPhoto ? 'scan' : start);
  const [date, setDate] = useState(today ?? currentDate.format(new Date()));
  const [store, setStore] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([emptyLine(1)]);
  const [json, setJson] = useState('');
  const [promptState, setPromptState] = useState<'idle' | 'copied' | 'shown'>('idle');
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [draftPhoto, setDraftPhoto] = useState<File | null>(null);
  const [receiptTotal, setReceiptTotal] = useState<{ cents: number | null } | null>(null);
  const [checkedReceipt, setCheckedReceipt] = useState(false);
  const [preview, setPreview] = useState<Purchase[] | null>(null);
  const [missingDates, setMissingDates] = useState<number[]>([]);
  const [saved, setSaved] = useState<PurchaseResult[]>([]);
  const [refreshError, setRefreshError] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(2);
  const upload = useRef<HTMLInputElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const saving = useRef(false);
  const manualReceiptId = useRef<string | undefined>(undefined);
  const complete = preview && saved.length === preview.length;
  const phase = complete ? 'done' : preview ? 'review' : 'entry';

  useEffect(() => {
    stepHeading.current?.focus();
  }, [phase]);

  const [persianKeys, setPersianKeys] = useState(!isEnglish);
  const sampleDate = date || today || currentDate.format(new Date());
  const sampleStore = itemLanguage === 'fa' ? 'میگروس' : 'Migros';
  const sampleLine = itemLanguage === 'fa'
    ? { name: 'گوجه خشک', details: 'گوجه‌فرنگی خشک‌شده در روغن', quantity: '۱۶۰ گرم' }
    : { name: 'Sun-dried tomatoes', details: 'Sun-dried tomatoes in oil', quantity: '160 g' };
  const sample = JSON.stringify(persianKeys ? {
    تاریخ: sampleDate, فروشگاه: sampleStore, مجموع: 1.65,
    کالاها: [{
      نام_کلی: sampleLine.name, نام_جزئی: sampleLine.details, برند: 'M-Budget', مقدار: sampleLine.quantity, قیمت: 1.65,
    }],
  } : {
    date: sampleDate, store: sampleStore, total: 1.65,
    items: [{ ...sampleLine, brand: 'M-Budget', amount: 1.65 }],
  }, null, 2);

  const prompt = receiptPrompt[isEnglish ? 'en' : 'fa'];

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setPromptState('copied');
    } catch {
      // Clipboard access can be blocked, so leave the text ready to select.
      setPromptState('shown');
    }
  }

  function updateLine(key: number, change: Partial<DraftLine>) {
    setLines(previous => previous.map(line => line.key === key ? { ...line, ...change } : line));
  }

  function applyReceiptDraft(draft: ReceiptDraft, photo: File | null) {
    setDate(draft.date ?? '');
    setStore(draft.store);
    setLines(draft.items.map(item => ({
      ...emptyLine(nextKey.current++),
      name: item.name,
      details: item.details,
      quantity: item.quantity,
      amount: item.amountCents === null ? '' : (item.amountCents / 100).toFixed(2),
      pantry: item.kind === 'adjustment' ? false : undefined,
      source: item.source,
    })));
    manualReceiptId.current = undefined;
    setDraftPhoto(photo);
    setReceiptTotal({ cents: draft.totalCents });
    setError('');
    setScanning(false);
    setMode('manual');
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError('');
    if (file.size > maxBatchBytes) {
      setError(t('حداکثر حجم فایل JSON برابر ۲۵۶ کیلوبایت است.', 'Choose a JSON file up to 256 KB.'));
      return;
    }
    setReading(true);
    try {
      setJson(await file.text());
      setFileName(file.name);
    } catch {
      setError(t('فایل خوانده نشد. فایل دیگری را انتخاب کنید یا متن JSON را بچسبانید.', 'Could not read the file. Choose another file or paste JSON.'));
    } finally {
      setReading(false);
    }
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'scan') return;
    setError('');
    try {
      let value: unknown;
      if (mode === 'json') {
        if (!json.trim()) throw new Error(t('متن JSON را بچسبانید یا یک فایل انتخاب کنید.', 'Paste JSON or choose a file.'));
        if (new TextEncoder().encode(json).length > maxBatchBytes) throw new Error(t('حداکثر حجم JSON برابر ۲۵۶ کیلوبایت است.', 'JSON must be 256 KB or less.'));
        try {
          value = JSON.parse(json.replace(/^\uFEFF/, ''));
        } catch {
          throw new Error(t('ساختار JSON معتبر نیست. پرانتزها، ویرگول‌ها و علامت‌های نقل‌قول را بررسی کنید.', 'Invalid JSON. Check brackets, commas and quotation marks.'));
        }
      } else {
        manualReceiptId.current ??= globalThis.crypto?.randomUUID?.();
        value = {
          date,
          store: store.trim() || 'نامشخص',
          receiptId: telegramPhoto ? `telegram:${telegramPhoto.id}` : receiptTotal ? undefined : manualReceiptId.current,
          items: lines.map(line => ({
            name: line.name, details: line.details || undefined, brand: line.brand || undefined,
            quantity: line.quantity || undefined, amount: line.amount.trim() || undefined,
            section: restocksDraft(line) ? line.section || undefined : undefined, pantry: restocksDraft(line),
          })),
        };
      }
      const purchases = prepareReceipts(value, inventorySections, mode === 'json');
      setMissingDates(purchases.flatMap((purchase, index) => purchase.date ? [] : [index]));
      setPreview(purchases);
      setSaved([]);
      setCheckedReceipt(false);
    } catch (error) {
      setError(error instanceof Error ? message(error.message) : t('اطلاعات خرید معتبر نیست.', 'Invalid purchase information.'));
    }
  }

  async function refresh() {
    setRefreshError(false);
    try {
      await onPurchaseImported();
    } catch {
      setRefreshError(true);
    }
  }

  function editDate(index: number, date: string) {
    setPreview(previous => previous?.map((purchase, i) => i === index ? { ...purchase, date } : purchase) ?? null);
  }

  function edit() {
    if (mode === 'json' && preview && saved.length) {
      // Keep the original key names but never offer to edit an acknowledged purchase.
      const receipts = JSON.parse(json.replace(/^\uFEFF/, '')).slice(saved.length);
      setJson(JSON.stringify(receipts, null, 2));
      setFileName('');
    }
    setPreview(null);
    setSaved([]);
    setError('');
  }

  async function submit() {
    if (!preview || saving.current || complete || missingDate || (needsReceiptCheck && !checkedReceipt)) return;
    saving.current = true;
    setBusy(true);
    setError('');
    let count = saved.length;
    try {
      // Validate the whole selection before writing. Each save is an atomic, replayable receipt.
      const purchases = prepareReceipts(preview, inventorySections);
      for (const purchase of purchases.slice(count)) {
        const response = await request<{ ok: true; result: PurchaseResult }>('/api/op', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: operationBody(purchase),
        });
        setSaved(previous => [...previous, response.result]);
        count++;
      }
    } catch (error) {
      const reason = error instanceof Error ? message(error.message) : t('خرید ثبت نشد. دوباره تلاش کنید.', 'Could not save the purchase. Try again.');
      const index = numbers.format(count + 1);
      setError(preview.length === 1 ? reason : t(`فیش ${index}، ${reason}`, `Receipt ${index} · ${reason}`));
    } finally {
      if (count > saved.length) await refresh();
      saving.current = false;
      setBusy(false);
    }
  }

  const first = preview?.[0];
  const total = first ? totalCents(first) : 0;
  const missingDate = preview?.some(purchase => !purchase.date);
  const scanned = mode === 'manual' ? receiptTotal : null;
  const needsReceiptCheck = Boolean(first && scanned &&
    (scanned.cents === null || scanned.cents !== total || first.items.some(line => line.amountCents === undefined)));
  const added = saved.filter(row => !row.duplicate);
  const duplicates = saved.length - added.length;
  const historical = added.reduce((count, row) => count + (row.historical ?? 0), 0);
  const expenses = added.reduce((count, row) => count + row.expenses, 0);
  const archived = added.reduce((count, row) => count + row.archived, 0);

  return (
    <div className="workbench purchase-import-shell">
      <WorkbenchDialog title={telegramPhoto ? t('فیش تلگرام', 'Telegram receipt') : t('ثبت خرید انجام‌شده', 'Record a purchase')} close={onClose} busy={busy || reading}>
        {complete ? (
          <div className="purchase-import-success" role="status">
            <span className="workbench-tile-icon"><Check size={22} aria-hidden="true" /></span>
            <div>
              <h3 ref={stepHeading} tabIndex={-1}>{added.length ? t('خرید ثبت شد', 'Purchase saved') : t('این خرید پیش‌تر ثبت شده است', 'Already saved')}</h3>
              {added.length > 0 && <p>{t(
                `${numbers.format(added.length)} فیش و ${numbers.format(expenses)} ردیف هزینه ثبت شد. ${numbers.format(archived)} قلم از فهرست خرید به سابقه رفت.`,
                `Saved ${numbers.format(added.length)} ${added.length === 1 ? 'receipt' : 'receipts'} and ${numbers.format(expenses)} ${expenses === 1 ? 'expense' : 'expenses'}. Checked off ${numbers.format(archived)} shopping list ${archived === 1 ? 'item' : 'items'}.`,
              )}</p>}
              {duplicates > 0 && preview.length > 1 && <p>{t(
                `${numbers.format(duplicates)} فیش تکراری بود.`, `Skipped ${numbers.format(duplicates)} duplicate ${duplicates === 1 ? 'receipt' : 'receipts'}.`,
              )}</p>}
              {historical > 0 && <p>{t(
                `${numbers.format(historical)} قلم مربوط به قبل از آخرین اتمام موجودی یا درخواست خرید بود و فقط در سابقه و هزینه‌ها ثبت شد.`,
                `For ${numbers.format(historical)} older ${historical === 1 ? 'item' : 'items'}, only history and expenses changed. The purchase predates a shopping request or the day you ran out.`,
              )}</p>}
              {refreshError && <p className="workbench-dialog-error">{t('خرید ذخیره شد. برای دیدن تغییرات، صفحه را دوباره بارگیری کنید.', 'Purchase saved. Reload the page to see your changes.')}</p>}
            </div>
            <button type="button" className="workbench-button workbench-button--primary" disabled={busy} onClick={onClose}>{t('تمام', 'Done')}</button>
          </div>
        ) : preview ? (
          <div className="purchase-import-preview">
            <h3 ref={stepHeading} tabIndex={-1}>{t('بازبینی خرید', 'Review purchase')}</h3>
            {preview.length > 1 && <p className="workbench-dialog-copy" role="status">
              {saved.length > 0 && <>{t('ثبت‌شده', 'Saved')} {numbers.format(saved.length)} {t('از', 'of')} </>}
              {numbers.format(preview.length)} {t('فیش · جمع مبلغ‌ها', 'receipts · Total')} <bdi>{formatChf(preview.reduce((sum, purchase) => sum + totalCents(purchase), 0))}</bdi>
            </p>}
            {needsReceiptCheck && (
              <div className="receipt-check">
                <p>{scanned?.cents == null ? t('مبلغ کل فیش خوانده نشد.', 'Could not read the receipt total.') :
                  <>{t('جمع فیش', 'Receipt total')} <bdi>{formatChf(scanned.cents)}</bdi> · {t('جمع اقلام', 'Item total')} <bdi>{formatChf(total)}</bdi></>}</p>
                <label className="purchase-import-checkbox"><input type="checkbox" checked={checkedReceipt} onChange={event => setCheckedReceipt(event.target.checked)} /><span>{t('قیمت‌ها و اقلام را با فیش بررسی کردم', 'I checked the items and prices against the receipt')}</span></label>
              </div>
            )}
            {scanned && draftPhoto && <ReceiptPhoto file={draftPhoto} />}
            {preview.map((purchase, index) => (
              <PurchasePreview key={index} purchase={purchase} saved={saved[index]} locked={busy || Boolean(saved[index])}
                onDate={missingDates.includes(index) ? date => editDate(index, date) : undefined} />
            ))}
            {missingDate && <p className="receipt-check">{t('برای فیش‌های بدون تاریخ، تاریخ خرید را مشخص کنید.', 'Enter the missing purchase dates to continue.')}</p>}
            {error && <p className="workbench-dialog-error" role="alert">{error}</p>}
            <div className="workbench-dialog-actions">
              <button className="workbench-button workbench-button--quiet" type="button" disabled={busy} onClick={edit}>
                {saved.length ? t('ویرایش فیش‌های باقی‌مانده', 'Edit remaining receipts') : t('ویرایش', 'Edit')}
              </button>
              <button className="workbench-button workbench-button--primary" type="button" disabled={busy || missingDate || (needsReceiptCheck && !checkedReceipt)} onClick={() => void submit()}>
                {busy ? t('در حال ثبت خرید…', 'Saving…') : saved.length ? t('ادامهٔ ثبت از فیش بعدی', 'Resume saving') : t('تأیید و ثبت خرید', 'Confirm and save')}
              </button>
            </div>
          </div>
        ) : (
          <form className="purchase-import" onSubmit={review}>
            <p className="workbench-dialog-copy">{t('اقلام خریداری‌شده در سابقه ثبت می‌شوند. مبلغ‌ها به هزینه‌ها می‌روند و اقلام هم‌نام در فهرست خرید تکمیل می‌شوند.', 'Saving adds items to your purchase history, records prices in expenses and checks off matching items on your shopping list.')}</p>
            {!telegramPhoto && <div className="workbench-tabs purchase-import-tabs" role="group" aria-label={t('روش ورود خرید', 'Purchase entry method')}>
              <button type="button" aria-pressed={mode === 'manual'} disabled={reading || scanning} onClick={() => { setMode('manual'); setError(''); }}>
                <ReceiptText size={16} aria-hidden="true" /> {t('ورود دستی', 'Manual')}
              </button>
              <button type="button" aria-pressed={mode === 'json'} disabled={reading || scanning} onClick={() => { setMode('json'); setError(''); }}>
                <FileJson size={16} aria-hidden="true" /> {t('ورود JSON', 'JSON')}
              </button>
              <button type="button" aria-pressed={mode === 'scan'} disabled={reading || scanning} onClick={() => { setMode('scan'); setError(''); }}>
                <Camera size={16} aria-hidden="true" /> {t('عکس فیش', 'Photo')}
              </button>
            </div>}
            {mode === 'scan' && <ReceiptScan initialPhoto={telegramPhoto?.file} onDraft={applyReceiptDraft} onBusy={setScanning} />}
            {mode === 'manual' ? (
              <>
                {scanned && <p className="receipt-check">{t('پیش‌نویس فیش را بررسی و هر جا لازم است اصلاح کنید.', 'Review the draft and correct anything that looks wrong.')}
                  {scanned.cents !== null && <bdi>{t('جمع فیش', 'Receipt total')} {formatChf(scanned.cents)}</bdi>}
                </p>}
                {scanned && draftPhoto && <ReceiptPhoto file={draftPhoto} />}
                <div className="workbench-form-fields purchase-import-columns">
                  <label><span>{t('تاریخ خرید', 'Purchase date')}</span><input type="date" min="1700-01-01" max="2199-12-31" required value={date} onChange={event => setDate(event.target.value)} /></label>
                  <label><span>{t('فروشگاه (اختیاری)', 'Store (optional)')}</span><input value={store} maxLength={100} onChange={event => setStore(event.target.value)} placeholder={t('مثلاً میگروس', 'e.g. Migros')} dir="auto" /></label>
                </div>
                <div className="purchase-import-lines">
                  {lines.map((line, index) => (
                    <fieldset className="purchase-import-line" key={line.key}>
                      <legend>{t('قلم', 'Item')} {numbers.format(index + 1)}</legend>
                      {line.source && <p className="receipt-source"><bdi>{line.source}</bdi></p>}
                      {line.source && !line.name.trim() && <p className="receipt-source">{t('نام این قلم را از روی عکس فیش وارد کنید.', 'Enter the item name from the receipt photo.')}</p>}
                      <div className="workbench-form-fields">
                        <div className="purchase-import-line-name">
                          <label><span>{t('نام قلم', 'General name')}</span><input required value={line.name} maxLength={200} placeholder={t('مثلاً گوجه خشک', 'e.g. Sun-dried tomatoes')} onChange={event => updateLine(line.key, { name: event.target.value })} dir="auto" /></label>
                          {lines.length > 1 && <button type="button" className="workbench-icon-button workbench-icon-button--danger" aria-label={`${t('حذف قلم', 'Remove item')} ${numbers.format(index + 1)}`} onClick={() => setLines(previous => previous.filter(({ key }) => key !== line.key))}><Trash2 size={18} aria-hidden="true" /></button>}
                        </div>
                        <label><span>{t('مشخصات (اختیاری)', 'Details (optional)')}</span><input value={line.details} maxLength={800} placeholder={t('برند، وزن یا نوع بسته‌بندی', 'Brand, weight or packaging')} onChange={event => updateLine(line.key, { details: event.target.value })} dir="auto" /></label>
                        <div className="purchase-import-columns">
                          <label><span>{t('قیمت خرید به فرانک (اختیاری)', 'Price in CHF (optional)')}</span><input value={line.amount} inputMode="decimal" placeholder="4.80" dir="ltr" onChange={event => updateLine(line.key, { amount: event.target.value })} /></label>
                          <label><span>{t('مقدار (اختیاری)', 'Quantity (optional)')}</span><input value={line.quantity} maxLength={200} placeholder={t('۲ بسته', '2 packs')} onChange={event => updateLine(line.key, { quantity: event.target.value })} dir="auto" /></label>
                        </div>
                      </div>
                      <details className="purchase-import-line-options">
                        <summary>{t('برند و تنظیمات موجودی', 'Brand and pantry settings')}</summary>
                        <div className="workbench-form-fields">
                          <label><span>{t('برند (اختیاری)', 'Brand (optional)')}</span><input value={line.brand} maxLength={160} onChange={event => updateLine(line.key, { brand: event.target.value })} dir="auto" /></label>
                          <label className="purchase-import-checkbox"><input type="checkbox" disabled={/^[−-]/.test(line.amount.trimStart())} checked={restocksDraft(line)} onChange={event => updateLine(line.key, { pantry: event.target.checked })} /><span>{t('در موجودی ثبت شود', 'Add to pantry')}</span></label>
                          {restocksDraft(line) && inventorySections.length > 0 && (
                            <label><span>{t('دستهٔ موجودی', 'Pantry category')}</span><select value={line.section} onChange={event => updateLine(line.key, { section: event.target.value })}>
                              <option value="">{t('تشخیص خودکار', 'Automatic')}</option>
                              {inventorySections.map(section => <option key={section} value={section}>{label(section)}</option>)}
                            </select></label>
                          )}
                        </div>
                      </details>
                    </fieldset>
                  ))}
                </div>
                <button type="button" className="workbench-button workbench-button--quiet" disabled={lines.length === maxItems} onClick={() => {
                  const line = emptyLine(nextKey.current++);
                  setLines(previous => [...previous, line]);
                }}><Plus size={17} aria-hidden="true" /> {t('افزودن قلم', 'Add item')}</button>
              </>
            ) : mode === 'json' && (
              <div className="purchase-import-json">
                <div className="purchase-import-prompt">
                  <p>{t('اگر فیش را با یک مدل هوش مصنوعی دیگر به JSON تبدیل می‌کنید، این دستور را همراه عکس فیش به آن بدهید و پاسخش را در کادر زیر بچسبانید.', 'Using another AI model to turn receipts into JSON? Give it these instructions with the photo, then paste its answer below.')}</p>
                  <button type="button" className="workbench-button workbench-button--quiet" onClick={() => void copyPrompt()}>
                    {promptState === 'copied' ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                    <span aria-live="polite">{promptState === 'copied' ? t('کپی شد', 'Copied') : t('کپی دستور', 'Copy instructions')}</span>
                  </button>
                  {promptState === 'shown' && <textarea readOnly rows={10} dir="auto" value={prompt} autoFocus onFocus={event => event.currentTarget.select()} aria-label={t('دستور برای مدل دیگر', 'Instructions for the other model')} />}
                </div>
                <label htmlFor="purchase-json">{t('متن JSON خرید', 'Purchase JSON')}</label>
                <textarea id="purchase-json" rows={8} dir="ltr" value={json} spellCheck={false} readOnly={reading} onChange={event => { setJson(event.target.value); setFileName(''); }} />
                <div className="purchase-import-file">
                  <input ref={upload} type="file" accept=".json,application/json" onChange={event => void readFile(event)} hidden />
                  <button type="button" className="workbench-button workbench-button--quiet" disabled={reading} onClick={() => upload.current?.click()}><Upload size={17} aria-hidden="true" /> {t('انتخاب فایل JSON', 'Choose JSON file')}</button>
                  {reading ? <span role="status">{t('در حال خواندن فایل…', 'Reading file…')}</span> : fileName && <bdi>{fileName}</bdi>}
                </div>
                <details className="purchase-import-example">
                  <summary>{t('قالب و نمونهٔ JSON', 'JSON format and example')}</summary>
                  <p>{isEnglish
                    ? <>Enter one receipt or an array of up to 25 receipts with up to 25 items each. Use <bdi>YYYY-MM-DD</bdi> or <bdi>DD.MM.YYYY</bdi> for dates. You can fill in missing dates during review.</>
                    : <>یک فیش یا آرایه‌ای از حداکثر ۲۵ فیش وارد کنید. هر فیش تا ۲۵ قلم می‌پذیرد. تاریخ به شکل <bdi>YYYY-MM-DD</bdi> یا <bdi>DD.MM.YYYY</bdi> است. اگر تاریخ خالی باشد، در بازبینی می‌توانید آن را انتخاب کنید.</>}</p>
                  <dl className="purchase-import-keys">
                    <dt>{t('فروشگاه، تاریخ، کالاها', 'Store, purchase date and items')}</dt><dd dir="ltr">store, date, items</dd>
                    <dt>{t('نام_کلی برای تطبیق با فهرست خرید', 'General name for shopping list matching')}</dt><dd dir="ltr">name</dd>
                    <dt>{t('نام_جزئی برای شرح دقیق کالا', 'Detailed product description')}</dt><dd dir="ltr">details</dd>
                    <dt>{t('برند، مقدار', 'Brand and quantity')}</dt><dd dir="ltr">brand, quantity</dd>
                    <dt>{t('قیمت هر ردیف پس از تخفیف، به فرانک', 'Line total in CHF after discounts')}</dt><dd dir="ltr">amount</dd>
                    <dt>{t('مجموع فیش برای بررسی جمع اقلام', 'Printed total to verify the sum')}</dt><dd dir="ltr">total</dd>
                    <dt>{t('تاریخ_انقضا، موجودی', 'Use-by date and add to pantry')}</dt><dd dir="ltr">useBy, pantry</dd>
                    <dt>{t('دسته_موجودی، دسته_هزینه', 'Pantry and expense categories')}</dt><dd dir="ltr">section, category</dd>
                    <dt>{t('شناسه_رسید', 'Unique receipt ID')}</dt><dd dir="ltr">receiptId</dd>
                  </dl>
                  <p>{isEnglish
                    ? <>Persian keys also work. Set <code>"pantry": false</code> to skip adding an item to the pantry. For separate identical receipts, give each a different <code>receiptId</code>.</>
                    : <>کلیدهای فارسی هم پذیرفته می‌شوند. برای خریدی که وارد موجودی نمی‌شود <code dir="ltr">"pantry": false</code> بگذارید. برای دو فیش یکسان شناسه‌های متفاوت <code dir="ltr">receiptId</code> وارد کنید.</>}</p>
                  <div className="workbench-tabs" role="group" aria-label={t('زبان کلیدهای نمونه', 'Example key language')}>
                    <button type="button" aria-pressed={!persianKeys} onClick={() => setPersianKeys(false)}>{t('نمونهٔ انگلیسی', 'English keys')}</button>
                    <button type="button" aria-pressed={persianKeys} onClick={() => setPersianKeys(true)}>{t('نمونهٔ فارسی', 'Persian keys')}</button>
                  </div>
                  <pre dir="ltr">{sample}</pre>
                  {!json && <button type="button" className="workbench-button workbench-button--quiet" onClick={() => setJson(sample)}>{t('درج نمونه در کادر', 'Insert example')}</button>}
                </details>
              </div>
            )}
            {error && <p className="workbench-dialog-error" role="alert">{error}</p>}
            <div className="workbench-dialog-actions">
              <button className="workbench-button workbench-button--quiet" type="button" disabled={reading} onClick={onClose}>{t('انصراف', 'Cancel')}</button>
              {mode !== 'scan' && <button className="workbench-button workbench-button--primary" type="submit" disabled={reading}>{t('بازبینی خرید', 'Review purchase')}</button>}
            </div>
          </form>
        )}
      </WorkbenchDialog>
    </div>
  );
}
