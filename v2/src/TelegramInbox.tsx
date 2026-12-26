import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, ExternalLink, RefreshCw, Send, Trash2, X } from 'lucide-react';
import { request } from './api';
import { locale, t } from './language';

type PendingPhoto = { id: string; createdAt: string };
type Status = { enabled: boolean; linked: boolean; canUnlink?: boolean; bot: string; receipts: PendingPhoto[] };
export type TelegramPhoto = { id: string; file: File };

const number = new Intl.NumberFormat(locale);
const date = new Intl.DateTimeFormat(locale, {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Zurich', calendar: 'gregory',
});
const disabled: Status = { enabled: false, linked: false, bot: '', receipts: [] };

function inboxLink() {
  return /^#telegram(?:\/[a-f0-9]{64})?$/.test(location.hash) ? location.hash : '';
}

export function useTelegram() {
  const [data, setData] = useState<Status>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(() => Boolean(inboxLink()));
  const read = useRef<AbortController>(null);
  const direct = useRef(inboxLink());

  const refresh = useCallback(async () => {
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch('/api/telegram', { cache: 'no-store', signal: controller.signal });
      if (response.status !== 404 && !response.ok) throw new Error();
      const result: Status = response.status === 404 ? disabled : await response.json();
      if (!Array.isArray(result?.receipts)) throw new Error();
      if (!controller.signal.aborted) setData(result);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    function openLink() {
      const link = inboxLink();
      if (link) {
        direct.current = link;
        setOpen(true);
        void refresh();
      }
    }
    function resume() {
      if (document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    window.addEventListener('hashchange', openLink);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    return () => {
      read.current?.abort();
      window.removeEventListener('hashchange', openLink);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
    };
  }, [refresh]);

  function show() {
    direct.current = '';
    setOpen(true);
    void refresh();
  }

  function close() {
    direct.current = '';
    setOpen(false);
    if (inboxLink()) history.replaceState(history.state, '', '#overview');
  }

  const count = data?.enabled && data.linked ? data.receipts.length : 0;
  return { open, close, show, data, direct, refresh, loading, failed, count };
}

type Inbox = ReturnType<typeof useTelegram>;

export function TelegramSettings({ inbox, onOpen }: { inbox: Inbox; onOpen: () => void }) {
  return (
    <button type="button" className="button telegram-settings" aria-haspopup="dialog" onClick={onOpen}>
      <Send size={18} aria-hidden="true" />
      {t('فیش‌های تلگرام', 'Telegram receipts')}
      <span>{inbox.count ? t(`${number.format(inbox.count)} فیش`, `${number.format(inbox.count)} pending`)
        : inbox.data?.linked ? t('متصل', 'Linked') : t('تنظیمات', 'Set up')}</span>
    </button>
  );
}

function receivedAt(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : date.format(parsed);
}

function BotGuide() {
  return <>
    <p>{t('برای تغییر موجودی، دکمهٔ «تمام شد» یا «افزودن» را بزنید و سپس متن، پیام صوتی، عکس یا JSON بفرستید.',
      'To change your stock, tap Used up or Add, then type, talk, or send a photo or JSON.')}</p>
    <p>{t('نام‌هایی که برای «تمام شد» تایپ می‌کنید بی‌درنگ ثبت می‌شوند و قابل بازگرداندن‌اند. برای پیام صوتی و عکس، ابتدا برداشت ربات نمایش داده می‌شود و منتظر تأیید شما می‌ماند.',
      'Names you type for Used up are saved at once, with an Undo button. Voice notes and photos show what was understood and wait for your tap.')}</p>
    <p>{t('برای ثبت قیمت‌ها، عکس فیش را با «افزودن» بفرستید. «لیست خرید»، «موجودی» و «پیشنهاد غذا» دکمهٔ جدا دارند و بقیه زیر «بیشتر» است.',
      'Send a receipt photo to Add and its prices are read too. Shopping, Pantry and Dinner ideas have their own buttons; the rest is under More.')}</p>
    <details>
      <summary>{t('پیام صوتی و متن', 'Voice and text')}</summary>
      <p>{t('ارسال صدا اختیاری است. ربات برای تبدیل پیام صوتی به متن (تا ۴۵ ثانیه) از هوش مصنوعی کلادفلر استفاده می‌کند. می‌توانید متن تبدیل‌شدهٔ تلگرام را بچسبانید یا فهرست را بنویسید. فهرست متنی با قواعد برنامه هم آماده می‌شود.',
        'Sending audio is optional. The bot uses Cloudflare AI for voice notes up to 45 seconds. You can paste Telegram’s transcript or type the list instead. Text lists also work with built-in rules.')}</p>
      <p>{t('برای ورود دستی بدون هوش مصنوعی، در سایت از «موجودی ← افزودن ← چند قلم» استفاده کنید، هر قلم را در یک سطر بنویسید و «هر خط یک قلم» را بزنید.',
        'For manual entry without AI, open Pantry → Add → Several on the site, paste a list and choose One item per line.')}</p>
    </details>
  </>;
}

function post<T>(action: 'link' | 'unlink' | 'dismiss', body: { id?: string } = {}) {
  return request<T>(`/api/telegram/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

export function TelegramInbox({ inbox, onPhoto }: { inbox: Inbox; onPhoto: (photo: TelegramPhoto) => void }) {
  const { data, close, direct, refresh, loading, failed } = inbox;
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ id?: string }>();
  const [working, setWorking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const active = useRef<AbortController>(null);
  const posting = useRef(false);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => {
      active.current?.abort();
      if (modal?.open) modal.close();
    };
  }, []);

  const select = useCallback(async (id: string) => {
    if (active.current || posting.current) return;
    const controller = new AbortController();
    active.current = controller;
    setDownloading(true);
    setError('');
    try {
      const response = await fetch(`/api/telegram/photo?id=${encodeURIComponent(id)}`, {
        cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (blob.type.split(';')[0] !== 'image/jpeg' || !blob.size || blob.size > 15 * 1024 * 1024) throw new Error();
      if (!controller.signal.aborted) onPhoto({ id, file: new File([blob], 'receipt.jpg', { type: 'image/jpeg' }) });
    } catch {
      if (!controller.signal.aborted) setError(t('دریافت عکس ممکن نشد. فهرست را به‌روز کنید و دوباره امتحان کنید.', 'Could not load the photo. Refresh the inbox and try again.'));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }, [onPhoto]);

  useEffect(() => {
    if (!direct.current || loading || failed || !data) return;
    const id = direct.current.split('/')[1];
    direct.current = '';
    if (!data.enabled || !data.linked) return;
    if (id) {
      // A stale link must never open a different photo, even if just one remains.
      if (data.receipts.some(receipt => receipt.id === id)) void select(id);
      else setError(t('این فیش دیگر در صف بررسی نیست.', 'This receipt is no longer waiting for review.'));
    } else if (data.receipts.length === 1) void select(data.receipts[0].id);
  }, [data, direct, loading, failed, select]);

  async function change(action: 'link' | 'unlink' | 'dismiss', id?: string) {
    if (posting.current || active.current) return;
    posting.current = true;
    setWorking(true);
    setError('');
    try {
      if (action === 'link') {
        const { url } = await post<{ url: string }>('link');
        const target = new URL(url);
        if (target.origin !== 'https://t.me' || target.username || target.password) throw new Error();
        setLink(target.href);
      } else {
        await post(action, { id });
        setConfirm(undefined);
        setLink('');
        await refresh();
      }
    } catch {
      setError(t('تغییر انجام نشد. دوباره امتحان کنید.', 'Could not complete that action. Try again.'));
    } finally {
      setWorking(false);
      posting.current = false;
    }
  }

  const busy = loading || working || downloading;
  return (
    <dialog ref={dialog} className="add-dialog telegram-inbox" aria-labelledby="telegram-title"
      onCancel={event => { event.preventDefault(); if (!working) close(); }}
      onClick={event => { if (event.target === event.currentTarget && !working) close(); }}>
      <div className="add-dialog__content">
        <header className="add-dialog__header">
          <h2 id="telegram-title"><Send size={21} aria-hidden="true" />{t('فیش‌های تلگرام', 'Telegram receipts')}</h2>
          <button className="icon-button" type="button" disabled={working} onClick={close} aria-label={t('بستن', 'Close')}><X size={22} /></button>
        </header>
        {failed ? <p role="alert" className="field-error">{t('دریافت وضعیت تلگرام ممکن نشد.', 'Could not load your Telegram inbox.')}</p>
          : !data ? <p role="status">{t('در حال بارگیری…', 'Loading…')}</p>
          : !data.enabled ? <p role="status">{t('اتصال ربات تلگرام در این نسخه فعال نیست. می‌توانید عکس فیش را از بخش ثبت خرید انتخاب کنید.', 'Telegram is disabled on this server. You can still choose a photo under Record purchase.')}</p>
          : !data.linked ? (
            <>
              <p>{t('با حساب خودتان در تلگرام ربات را شروع کنید. لینک اتصال ۱۰ دقیقه اعتبار دارد. آن را برای دیگران نفرستید.', 'Start the bot with your own Telegram account. The link expires in 10 minutes. Keep it private.')}</p>
              {link && (
                <a className="button button--primary" href={link} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={18} aria-hidden="true" />{t('باز کردن ربات و زدن Start', 'Open Telegram and press Start')}
                </a>
              )}
              <button className={link ? 'button' : 'button button--primary'} disabled={busy} onClick={() => void change('link')}>
                {link ? t('ساخت لینک جدید', 'Create another link') : t('اتصال تلگرام', 'Link Telegram')}
              </button>
              <BotGuide />
            </>
          ) : (
            <>
              <p className="telegram-status"><Check size={16} aria-hidden="true" />{t('متصل', 'Linked')} <bdi dir="ltr">{data.bot && '@' + data.bot.replace(/^@/, '')}</bdi></p>
              {data.bot && <a className="button button--primary" href={`https://t.me/${data.bot.replace(/^@/, '')}?start=menu`} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={18} aria-hidden="true" />{t('باز کردن منوی ربات', 'Open bot menu')}
              </a>}
              <BotGuide />
              <h3>{t('عکس‌های در انتظار بررسی', 'Pending photos')} · {number.format(data.receipts.length)}</h3>
              {data.receipts.length > 0 && <p className="field-hint">{t('بررسی در سایت اختیاری است. با انتخاب عکس، دستگاه شما آن را دوباره می‌خواند. اصلاحات پیش‌نویس تلگرام اینجا نشان داده نمی‌شود.',
                'Website review is optional. Selecting a photo scans it again on this device. Edits to the Telegram draft stay in chat.')}</p>}
              {data.receipts.length > 0 ? (
                <ul>
                  {data.receipts.map(({ id, createdAt }, index) => (
                    <li key={id}>
                      <button type="button" className="button telegram-photo" disabled={busy || !!confirm} onClick={() => void select(id)}>
                        <Camera size={19} aria-hidden="true" />
                        <span>{t('فیش', 'Receipt')} {number.format(index + 1)}<small>{receivedAt(createdAt)}</small></span>
                      </button>
                      <button type="button" className="icon-button" aria-label={t(`حذف فیش ${number.format(index + 1)}`, `Dismiss receipt ${number.format(index + 1)}`)}
                        disabled={busy || !!confirm} onClick={() => setConfirm({ id })}><Trash2 size={17} /></button>
                    </li>
                  ))}
                </ul>
              ) : <p className="field-hint">{t('هنوز عکسی در انتظار بررسی نیست.', 'No photos waiting for review.')}</p>}
              {confirm ? (
                <div className="telegram-confirm">
                  <p>{confirm.id ? t('این فیش و پیش‌نویس آن بدون ثبت خرید از صف حذف شوند؟', 'Remove this photo and its draft from the queue without recording a purchase?')
                    : t('اتصال تلگرام قطع شود؟ عکس‌ها و پیش‌نویس‌های در انتظار بررسی از صف حذف می‌شوند.', 'Unlink Telegram? This clears pending photos and drafts from the kitchen.')}</p>
                  <button className="button" disabled={busy} onClick={() => setConfirm(undefined)}>{t('انصراف', 'Cancel')}</button>
                  <button className="button button--primary" disabled={busy} onClick={() => void change(confirm.id ? 'dismiss' : 'unlink', confirm.id)}>
                    {confirm.id ? t('حذف از صف', 'Dismiss') : t('قطع اتصال', 'Unlink')}
                  </button>
                </div>
              ) : data.canUnlink !== false && (
                <button className="button telegram-unlink" disabled={busy} onClick={() => setConfirm({})}>
                  {t('قطع اتصال تلگرام', 'Unlink Telegram')}
                </button>
              )}
            </>
          )}
        {downloading && <p role="status">{t('در حال دریافت عکس…', 'Loading photo…')}</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <button className="button telegram-refresh" disabled={busy} onClick={() => { setError(''); void refresh(); }}>
          <RefreshCw size={16} aria-hidden="true" />{t('به‌روزرسانی', 'Refresh')}
        </button>
      </div>
    </dialog>
  );
}
