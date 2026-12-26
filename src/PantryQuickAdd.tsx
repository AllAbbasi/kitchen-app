import { Camera, Check, Mic, Plus, Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { maxPurchaseItems, prepareReceipts } from '../purchases/input.mjs';
import { redactReceipt } from '../receipts/text.mjs';
import { request } from './api';
import { itemLanguage, locale, message, t } from './language';
import { photoReceiptText } from './receipt-ocr';
import type { Mutate } from './types';
import './pantry-quick-add.css';

type Item = { name: string; details: string; quantity: string };
type Draft = { items: Item[]; transcript?: string; method: 'model' | 'rules' };
type Row = Item & { key: number };
const numbers = new Intl.NumberFormat(locale);
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' });
const seconds = 45;

async function recordVoice(signal: AbortSignal, ready: (recorder: MediaRecorder, left: number) => void) {
  const mimeType = typeof MediaRecorder !== 'undefined' && ['audio/webm', 'audio/ogg', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
  if (!navigator.mediaDevices?.getUserMedia || !mimeType) {
    throw new Error(t('ضبط صدا در این مرورگر ممکن نیست. فهرست را بنویسید.', 'This browser cannot record audio. Type or paste your list.'));
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let clock: number | undefined;
  let timeout: number | undefined;
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    const stop = () => { if (recorder.state === 'recording') recorder.stop(); };
    const audio = await new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder.onerror = () => reject(new Error(t('ضبط صدا قطع شد.', 'Recording was interrupted.')));
      signal.addEventListener('abort', stop, { once: true });
      recorder.start();
      const start = performance.now();
      ready(recorder, seconds);
      clock = window.setInterval(() => ready(recorder, Math.max(0, seconds - Math.floor((performance.now() - start) / 1000))), 1000);
      timeout = window.setTimeout(stop, seconds * 1000);
    });
    if (!audio.size || audio.size > 4 * 1024 * 1024) {
      throw new Error(t('دوباره ضبط کنید. حداکثر حجم صدا ۴ مگابایت است.', 'Record again with a clip under 4 MB.'));
    }
    return audio;
  } finally {
    window.clearTimeout(timeout);
    window.clearInterval(clock);
    stream.getTracks().forEach(track => track.stop());
  }
}

export function PantryQuickAdd({ busy, mode, file, section, mutate, onSaved }: {
  busy: boolean; mode: 'list' | 'voice' | 'photo'; file?: File; section?: string; mutate: Mutate; onSaved: () => void;
}) {
  const [source, setSource] = useState<'list' | 'receipt'>('list');
  const [text, setText] = useState('');
  // Once there is something written, by hand, voice or photo, the box stays.
  const [written, setWritten] = useState(mode === 'list');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [left, setLeft] = useState(0);
  const [receiptId] = useState(() => 'pantry:' + crypto.randomUUID());
  const [date] = useState(() => today.format(new Date()));
  const photo = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder>(null);
  const active = useRef<AbortController>(null);
  const nextKey = useRef(0);

  useEffect(() => () => active.current?.abort(), []);
  // Choosing voice or a photo starts right away. Deferred, so a double mount cannot start twice.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (mode === 'voice') void review(true);
      else if (file) void readPhoto(file);
    });
    return () => clearTimeout(timer);
  }, []);

  function reset() {
    active.current = null;
    recorder.current = null;
    setStatus('');
    setLeft(0);
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    try {
      await task(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof DOMException
        ? t('دسترسی میکروفون را بررسی کنید یا فهرست را بنویسید.', 'Check microphone access or type your list.')
        : cause instanceof Error ? message(cause.message) : t('دوباره تلاش کنید.', 'Try again.'));
    } finally {
      if (active.current === controller) reset();
    }
  }

  function readPhoto(file: File) {
    return run(async signal => {
      if (!/^image\/(?:jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024) {
        throw new Error(t('عکس JPG، PNG یا WebP تا ۱۵ مگابایت انتخاب کنید.', 'Choose a JPG, PNG or WebP image up to 15 MB.'));
      }
      const reading = t('خواندن فیش', 'Reading receipt');
      setStatus(reading);
      const raw = await photoReceiptText(file, signal, value => {
        if (!signal.aborted) setStatus(reading + ' ' + numbers.format(Math.round(value * 100)) + '%');
      });
      signal.throwIfAborted();
      const content = redactReceipt(raw).join('\n');
      if (!content) throw new Error(t('متنی پیدا نشد. عکس واضح‌تری بگیرید.', 'No text found. Try a clearer photo.'));
      setText(content);
      setWritten(true);
      setSource('receipt');
    });
  }

  function review(voice: boolean) {
    return run(async signal => {
      let audio: Blob | undefined;
      if (voice) {
        setStatus(t('در انتظار دسترسی به میکروفون', 'Waiting for microphone access'));
        audio = await recordVoice(signal, (device, remaining) => {
          if (signal.aborted) return;
          recorder.current = device;
          setLeft(remaining);
          setStatus(t('در حال ضبط', 'Recording'));
        });
        signal.throwIfAborted();
        setLeft(0);
      }
      setStatus(t('در حال آماده‌سازی فهرست…', 'Preparing your list…'));
      const draft = await request<Draft>(audio ? '/api/pantry/voice?language=' + itemLanguage : '/api/pantry/draft', {
        method: 'POST', signal, headers: { 'Content-Type': audio?.type ?? 'application/json' },
        body: audio ?? JSON.stringify({ text, language: itemLanguage, source }),
      });
      signal.throwIfAborted();
      if (draft.transcript) {
        setText(draft.transcript);
        setWritten(true);
      }
      setRows(draft.items.map(({ name, quantity, details }) => ({ key: nextKey.current++, name, quantity, details })));
    });
  }

  function manual() {
    const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
    if (lines.length > maxPurchaseItems || lines.some(name => name.length > 200)) {
      setError(t('تا ۲۵ سطر و حداکثر ۲۰۰ نویسه در هر سطر وارد کنید.', 'Use up to 25 lines with at most 200 characters per item.'));
      return;
    }
    setError('');
    setRows(lines.map(name => ({ key: nextKey.current++, name, details: '', quantity: '' })));
  }

  async function save() {
    setError('');
    try {
      const [purchase] = prepareReceipts({
        receiptId, date, store: t('در خانه', 'At home'),
        items: rows?.map(({ name, quantity, details }) => ({ name, quantity, details, section, pantry: true })),
      }, []);
      if (await mutate({ op: 'purchase.import', purchase })) onSaved();
      else setError(t('ثبت تأیید نشد. دوباره تلاش کنید.', 'Save unconfirmed. Retry with the same list.'));
    } catch (cause) {
      setError(cause instanceof Error ? message(cause.message) : t('فهرست را بررسی کنید.', 'Check your list.'));
    }
  }

  function field(item: Row, key: keyof Item, title: string) {
    return <label className={'quick-' + key}>
      <span>{title}</span>
      <input dir="auto" value={item[key]} disabled={busy} required={key === 'name'} maxLength={key === 'details' ? 800 : 200}
        onChange={event => {
          const value = event.currentTarget.value;
          setRows(items => items?.map(row => row.key === item.key ? { ...row, [key]: value } : row) ?? null);
        }} />
    </label>;
  }

  const warning = error && <p role="alert" className="workbench-dialog-error">{error}</p>;
  if (rows) return (
    <div className="pantry-quick">
      <p role="status" className="workbench-dialog-copy">{t('این‌ها به موجودی اضافه می‌شوند. در صورت اشتباه، آن‌ها را اصلاح کنید.', 'These will be added to your pantry. Fix anything that looks wrong.')}</p>
      {text && <details><summary>{t('متن اولیه', 'Original text')}</summary><p dir="auto">{text}</p></details>}
      <div className="quick-rows">
        {rows.map((item, index) => (
          <div key={item.key} role="group" aria-label={t('قلم ', 'Item ') + numbers.format(index + 1)} className="workbench-form-fields quick-row">
            {field(item, 'name', t('نام عمومی', 'Product name'))}
            {field(item, 'quantity', t('مقدار', 'Quantity'))}
            <button className="workbench-icon-button workbench-icon-button--danger" type="button" disabled={busy}
              aria-label={t('حذف ', 'Remove ') + (item.name || numbers.format(index + 1))} onClick={() => setRows(rows.filter(row => row.key !== item.key))}>
              <Trash2 size={18} aria-hidden="true" />
            </button>
            {field(item, 'details', t('جزئیات یا برند', 'Details or brand'))}
          </div>
        ))}
        <button className="workbench-button workbench-button--quiet" type="button" disabled={busy || rows.length >= maxPurchaseItems}
          onClick={() => setRows([...rows, { key: nextKey.current++, name: '', quantity: '', details: '' }])}>
          <Plus size={18} aria-hidden="true" />{t('قلم جدید', 'Add item')}
        </button>
      </div>
      {warning}
      <div className="workbench-dialog-actions">
        <button className="workbench-button workbench-button--quiet" type="button" disabled={busy} onClick={() => { setError(''); setRows(null); }}>
          {t('بازگشت به متن', 'Back to text')}
        </button>
        <button className="workbench-button workbench-button--primary" type="button" disabled={busy || !rows.length || rows.some(row => !row.name.trim())} onClick={save}>
          <Check size={18} aria-hidden="true" />{t('ثبت در موجودی', 'Save to pantry')} ({numbers.format(rows.length)})
        </button>
      </div>
    </div>
  );

  return (
    <div className="pantry-quick">
      <input hidden type="file" ref={photo} accept="image/jpeg,image/png,image/webp" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void readPhoto(file);
      }} />
      {status ? (
        <div className="quick-progress">
          <p role="status">{status} {left > 0 && numbers.format(left)}</p>
          {left > 0 && <button type="button" className="workbench-button workbench-button--primary"
            onClick={() => { if (recorder.current?.state === 'recording') recorder.current.stop(); }}>
            <Square size={15} aria-hidden="true" /> {t('پایان و بررسی', 'Stop and review')}
          </button>}
          <button type="button" className="workbench-button workbench-button--quiet"
            onClick={() => { active.current?.abort(); reset(); }}>{t('لغو', 'Cancel')}</button>
        </div>
      ) : <>
        {!written ? <button type="button" className="workbench-button workbench-button--quiet quick-start"
          onClick={() => mode === 'voice' ? void review(true) : photo.current?.click()}>
          {mode === 'voice' ? <><Mic size={17} aria-hidden="true" />{t('ضبط صدا', 'Record')}</>
            : <><Camera size={17} aria-hidden="true" />{t('انتخاب عکس', 'Choose a photo')}</>}
        </button> : <label className="quick-input">
          {source === 'receipt' ? t('متن فیش را قبل از ارسال بررسی کنید', 'Check the receipt text before sending') : t('هر قلم در یک خط', 'One item per line')}
          <textarea rows={5} dir="auto" value={text} placeholder={t('۲ کیلو سیب‌زمینی\nیک لیتر شیر\nپنیر فتا', '2 kg potatoes\n1 litre milk\nFeta cheese')}
            onChange={event => {
              setText(event.target.value);
              if (!event.target.value.trim()) setSource('list');
            }} />
        </label>}
        {warning}
        {written && <div className="workbench-dialog-actions">
          {source === 'list' && text.trim() && <button className="workbench-button workbench-button--quiet" type="button" onClick={manual}>
            {t('هر خط یک قلم', 'One item per line')}
          </button>}
          <button className="workbench-button workbench-button--primary" type="button" disabled={!text.trim()} onClick={() => review(false)}>
            {t('بررسی اقلام', 'Review items')}
          </button>
        </div>}
      </>}
    </div>
  );
}
