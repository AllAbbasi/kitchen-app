import { Camera, ListChecks } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { isReceiptLanguage, receiptLanguages } from '../receipts/languages.mjs';
import type { ReceiptLanguage } from '../receipts/languages.mjs';
import { extractReceipt } from '../receipts/scan.mjs';
import { photoReceiptText } from './receipt-ocr';
import { itemLanguage, locale, message, t } from './language';
import type { ReceiptDraft } from './types';

const maxImageBytes = 15 * 1024 * 1024;
const numbers = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });

export function ReceiptPhoto({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <details className="receipt-image">
      <summary>{t('دیدن عکس فیش', 'View receipt photo')}</summary>
      <img ref={image} alt={t('عکس انتخاب‌شدهٔ فیش', 'Selected receipt photo')} className="receipt-photo" />
    </details>
  );
}

export function ReceiptScan({ onDraft, onBusy, initialPhoto }: {
  onDraft: (draft: ReceiptDraft, photo: File | null) => void;
  onBusy: (busy: boolean) => void;
  initialPhoto?: File;
}) {
  const [receipt, setReceipt] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'idle' | 'ocr'>('idle');
  const [progress, setProgress] = useState(0);
  const [language, setLanguage] = useState<ReceiptLanguage>(itemLanguage);
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController>(null);

  const readPhoto = useCallback(async (file?: File) => {
    if (!file || active.current) return;
    setError('');
    if (!/^image\/(?:jpeg|png|webp)$/.test(file.type) || file.size > maxImageBytes) {
      setError(t('عکس JPG، PNG یا WebP تا ۱۵ مگابایت انتخاب کنید.', 'Choose a JPG, PNG or WebP image up to 15 MB.'));
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPhoto(file);
    setReceipt('');
    setStatus('ocr');
    setProgress(0);
    onBusy(true);
    try {
      const text = await photoReceiptText(file, controller.signal, setProgress);
      if (controller.signal.aborted) return;
      setReceipt(text);
      if (!text) setError(t('متنی در این عکس پیدا نشد. عکس روشن‌تر و نزدیک‌تری بگیرید.', 'No text found. Try taking a closer photo in better light.'));
    } catch {
      if (!controller.signal.aborted) setError(t('خواندن عکس ممکن نشد. عکس دیگری انتخاب کنید یا متن فیش را وارد کنید.', 'Could not read the photo. Try another image or paste the receipt text.'));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) {
        setStatus('idle');
        onBusy(false);
      }
    }
  }, [onBusy]);

  useEffect(() => {
    if (initialPhoto) void readPhoto(initialPhoto);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [initialPhoto, readPhoto]);

  function extract() {
    if (!receipt.trim() || active.current) return;
    setError('');
    try {
      onDraft(extractReceipt({ text: receipt, language }), photo);
    } catch (cause) {
      setError(cause instanceof Error ? message(cause.message) : t('استخراج پیش‌نویس ممکن نشد.', 'Could not create a draft.'));
    }
  }

  function selectLanguage(event: ChangeEvent<HTMLSelectElement>) {
    const value = event.target.value;
    if (!isReceiptLanguage(value)) return;
    setLanguage(value);
  }

  return (
    <div className="purchase-import-json receipt-scan">
      <p className="workbench-dialog-copy">{t('عکس و متن فیش روی همین دستگاه بررسی می‌شوند. پیش از ثبت می‌توانید نام، مشخصات و مبلغ هر قلم را اصلاح کنید.', 'Your device reads the photo and receipt text. Review each item’s name, details and price before saving.')}</p>
      <div className="purchase-import-file">
        {!initialPhoto && <>
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
            void readPhoto(event.target.files?.[0]);
            event.target.value = '';
          }} hidden />
          <button type="button" className="workbench-button workbench-button--quiet" disabled={status !== 'idle'} onClick={() => input.current?.click()}>
            <Camera size={17} aria-hidden="true" /> {t('انتخاب عکس فیش', 'Choose receipt photo')}
          </button>
        </>}
        {status === 'ocr' && <span role="status">{t('در حال خواندن عکس…', 'Reading photo…')} {progress > 0 && numbers.format(progress)}</span>}
      </div>
      {photo && <ReceiptPhoto file={photo} />}
      <label htmlFor="receipt-ocr-text">{t('متن فیش', 'Receipt text')}</label>
      <textarea id="receipt-ocr-text" rows={7} dir="auto" spellCheck={false} placeholder={t('متن خوانده‌شده اینجا می‌آید. می‌توانید متن را خودتان هم بچسبانید.', 'Scanned text appears here. You can also paste the receipt text.')} value={receipt}
        readOnly={status !== 'idle'} onChange={event => { setReceipt(event.target.value); setError(''); }} />
      <div className="workbench-form-fields">
        <label htmlFor="receipt-draft-language">
          <span>{t('زبان نام‌های شناخته‌شده', 'Language for recognised items')}</span>
          <select id="receipt-draft-language" dir="auto" value={language} onChange={selectLanguage}>
            {Object.entries(receiptLanguages).map(([code, { label }]) => <option key={code} value={code} lang={code}>{label}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="workbench-dialog-error" role="alert">{error}</p>}
      <button type="button" className="workbench-button workbench-button--primary" disabled={status !== 'idle' || !receipt.trim()} onClick={extract}>
        <ListChecks size={17} aria-hidden="true" /> {t('ساخت پیش‌نویس خرید', 'Create purchase draft')}
      </button>
      {initialPhoto && <button type="button" className="workbench-button workbench-button--quiet" disabled={status !== 'idle'} onClick={() => onDraft({
        date: null, store: '', totalCents: null,
        items: [{ name: '', quantity: '', details: '', kind: 'item', amountCents: null, source: '' }],
      }, initialPhoto)}>{t('ورود دستی از روی عکس', 'Enter items manually from photo')}</button>}
    </div>
  );
}
