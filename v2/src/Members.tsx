import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Copy, LogOut, Trash2, UserPlus, Users } from 'lucide-react';
import { isEnglish, t } from './language';
import './members.css';

type Me = { name: string; role: 'admin' | 'member'; builtin: boolean };
type Member = { id: string; name: string; role: Me['role']; shared: boolean };
type Household = { signup?: boolean; members: Member[]; invites: { name: string; role: Me['role']; shared: boolean }[] };
type Failures = Partial<Record<number, string>>;

async function call<T>(path: string, body?: object, failures: Failures = {}): Promise<T> {
  const response = await fetch(path, body ? {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    if (response.status === 401) location.reload();
    // Server messages are Persian, so English readers get the text chosen here.
    throw new Error(failures[response.status] ?? (!isEnglish && data?.error) ?? t('انجام نشد. دوباره تلاش کنید.', 'That did not work. Try again.'));
  }
  return data as T;
}

// This sits inside the settings form, so it uses no form of its own and Enter must not save the settings.
const onEnter = (run: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  run();
};

export function Members() {
  const [me, setMe] = useState<Me | null>(null);
  const [household, setHousehold] = useState<Household>({ members: [], invites: [] });
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const linkField = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const load = async () => setHousehold(await call<Household>('/api/members'));

  useEffect(() => {
    let active = true;
    void (async () => {
      // No accounts (the local server, or sign-in handled elsewhere) means no section at all.
      const response = await fetch('/api/me', { cache: 'no-store' });
      if (!response.ok) return;
      const user = await response.json() as Me;
      if (!active || !user?.name) return;
      setMe(user);
      if (user.role === 'admin') await load();
    })().catch(() => {});
    return () => { active = false; };
  }, []);

  // The new link appears below the button, often outside the dialog's view.
  useEffect(() => { if (link) linkField.current?.scrollIntoView({ block: 'center' }); }, [link]);

  if (!me) return null;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  const signOut = () => run(async () => {
    await call('/api/logout', {});
    location.replace('/');
  });

  const invite = () => run(async () => {
    if (!name.trim()) return;
    const result = await call<{ url: string }>('/api/invites', { name, shared }, {
      400: t('نام باید ۲ تا ۴۰ حرف باشد.', 'Use a name of 2 to 40 letters.'),
      409: t('این نام قبلاً ثبت شده است.', 'That name is taken.'),
    });
    setLink(result.url);
    setCopied(false);
    setName('');
    setShared(false);
    await load();
  });

  const openSignup = (open: boolean) => run(async () => {
    await call('/api/signup', { open });
    await load();
  });

  const remove = (body: { id: string } | { invite: string }) => run(async () => {
    await call('/api/members/remove', body);
    setRemoving('');
    setLink('');
    await load();
  });

  const changePassword = () => run(async () => {
    if (next.length < 10) throw new Error(t('رمز جدید باید دست‌کم ۱۰ نویسه باشد.', 'Use at least 10 characters.'));
    await call('/api/password', { current, next }, {
      403: t('رمز فعلی درست نیست.', 'The current password is wrong.'),
      429: t('تعداد تلاش‌ها زیاد است. بعداً دوباره تلاش کنید.', 'Too many attempts. Try again later.'),
    });
    setCurrent('');
    setNext('');
    setNotice({ text: t('رمز عبور تغییر کرد.', 'Password changed.') });
  });

  const copy = () => run(async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
  });

  const rows = [
    ...household.members.map(member => ({ key: member.id, name: member.name, role: member.role, shared: member.shared, pending: false, body: { id: member.id } })),
    ...household.invites.map(row => ({ key: 'invite:' + row.name, name: row.name, role: row.role, shared: row.shared, pending: true, body: { invite: row.name } })),
  ];

  return (
    <section className="members" aria-labelledby="members-title">
      <h3 id="members-title"><Users size={18} aria-hidden="true" />{t('حساب‌ها', 'Accounts')}</h3>
      <div className="members__row">
        <span><bdi>{me.name}</bdi>{me.role === 'admin' && <small>{t('مدیر', 'Admin')}</small>}</span>
        <button type="button" className="button members__quiet" onClick={signOut} disabled={busy}>
          <LogOut size={17} aria-hidden="true" />{t('خروج', 'Sign out')}
        </button>
      </div>

      {!me.builtin && (
        <details>
          <summary>{t('تغییر رمز عبور', 'Change password')}</summary>
          <div className="members__fields">
            <label>{t('رمز فعلی', 'Current password')}
              <input type="password" dir="ltr" autoComplete="current-password" value={current}
                onChange={event => setCurrent(event.target.value)} onKeyDown={onEnter(changePassword)} />
            </label>
            <label>{t('رمز جدید (دست‌کم ۱۰ نویسه)', 'New password (10 characters or more)')}
              <input type="password" dir="ltr" autoComplete="new-password" maxLength={200} value={next}
                onChange={event => setNext(event.target.value)} onKeyDown={onEnter(changePassword)} />
            </label>
            <button type="button" className="button button--primary" onClick={changePassword} disabled={busy || !current || !next}>
              {t('ذخیرهٔ رمز', 'Save password')}
            </button>
          </div>
        </details>
      )}

      {me.role === 'admin' && (
        <>
          <label className="members__check">
            <input type="checkbox" checked={Boolean(household.signup)} disabled={busy} onChange={event => openSignup(event.target.checked)} />
            {t('ثبت‌نام آزاد است', 'Anyone can create an account')}
          </label>
          <p>{household.signup
            ? <>{t('هر حساب جدید آشپزخانهٔ جداگانهٔ خود را دارد. نشانی ثبت‌نام:', 'Each new account gets its own empty kitchen. Address:')} <bdi dir="ltr">{location.host}/signup</bdi></>
            : t('غیرفعال است. عضویت فقط با دعوت مدیر ممکن است.', 'Off. People need an invitation from you.')}</p>
          {rows.length > 0 && (
            <ul>
              {rows.map(row => (
                <li key={row.key} className="members__row">
                  <span>
                    <bdi>{row.name}</bdi>
                    {row.role === 'admin' && <small>{t('مدیر', 'Admin')}</small>}
                    {row.shared && <small>{t('دسترسی مشترک', 'Shared')}</small>}
                    {row.pending && <small>{t('در انتظار پذیرش', 'Invited')}</small>}
                  </span>
                  {removing === row.key ? (
                    <span className="members__confirm">
                      <button type="button" className="button members__danger" onClick={() => remove(row.body)} disabled={busy}>{t('حذف', 'Remove')}</button>
                      <button type="button" className="button members__quiet" onClick={() => setRemoving('')}>{t('انصراف', 'Cancel')}</button>
                    </span>
                  ) : (!('id' in row.body) || row.name !== me.name) && (
                    <button type="button" className="icon-button" onClick={() => setRemoving(row.key)}
                      aria-label={t(`حذف ${row.name}`, `Remove ${row.name}`)}><Trash2 size={18} aria-hidden="true" /></button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="members__fields">
            <label>{t('دعوت عضو جدید', 'Invite someone')}
              <input dir="auto" maxLength={40} placeholder={t('نام', 'Name')} value={name}
                onChange={event => setName(event.target.value)} onKeyDown={onEnter(invite)} />
            </label>
            <label className="members__check">
              <input type="checkbox" checked={shared} onChange={event => setShared(event.target.checked)} />
              {t('دسترسی به همین آشپزخانه', 'Access to this kitchen')}
            </label>
            <p>{shared ? t('موجودی، خرید و هزینه‌های این آشپزخانه را می‌بیند و ویرایش می‌کند.', 'They will see and change this pantry, shopping list and spending.')
              : t('آشپزخانه‌ای جداگانه خواهد داشت.', 'They get their own separate kitchen.')}</p>
            <button type="button" className="button button--primary" onClick={invite} disabled={busy || !name.trim()}>
              <UserPlus size={17} aria-hidden="true" />{t('ساخت لینک دعوت', 'Create invite link')}
            </button>
            {link && (
              <>
                <input ref={linkField} readOnly dir="ltr" value={link} aria-label={t('لینک دعوت', 'Invite link')} onFocus={event => event.target.select()}
                  onKeyDown={onEnter(copy)} />
                <button type="button" className="button members__quiet" onClick={copy}>
                  <Copy size={17} aria-hidden="true" />{copied ? t('کپی شد', 'Copied') : t('کپی لینک', 'Copy link')}
                </button>
                <p>{t('این لینک یک‌بارمصرف است و ۷ روز اعتبار دارد.', 'Works once, for 7 days.')}</p>
              </>
            )}
          </div>
        </>
      )}

      {notice && <p className={notice.error ? 'field-error' : undefined} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    </section>
  );
}
