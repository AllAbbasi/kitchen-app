import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, ChefHat, ChevronLeft, ChevronRight, CircleAlert, Ellipsis, FileJson, House, Leaf, List, Mic, Package, Pencil, ReceiptText, Send, Settings, ShoppingBasket, WalletCards, X } from 'lucide-react';
import { getKitchen, runOperation } from './api';
import { features } from './features';
import { parseChf } from './item-display';
import { isEnglish, label, locale, message, productLabel, saveSettings, settings, t } from './language';
import type { LanguageSettings } from './language';
import { TelegramInbox, TelegramSettings, useTelegram, type TelegramPhoto } from './TelegramInbox';
import { Members } from './Members';
import { Picture } from './Picture';
import { ShoppingAdd } from './ShoppingAdd';
import type { AddToList, KitchenPage, KitchenState, Mutate, Operation } from './types';

const Pantry = lazy(() => import('./Pantry').then(module => ({ default: module.Pantry })));
const Shopping = lazy(() => import('./Shopping').then(module => ({ default: module.Shopping })));
const PantryQuickAdd = lazy(() => import('./PantryQuickAdd').then(module => ({ default: module.PantryQuickAdd })));
const PurchaseImport = lazy(() => import('./PurchaseImport').then(module => ({ default: module.PurchaseImport })));
const Recipes = lazy(() => import('./Recipes').then(module => ({ default: module.Recipes })));
const Expenses = lazy(() => import('./Expenses').then(module => ({ default: module.Expenses })));
const Household = lazy(() => import('./Household').then(module => ({ default: module.Household })));
const Cook = lazy(() => import('./Cook').then(module => ({ default: module.Cook })));
const CookPreview = lazy(() => import('./Cook').then(module => ({ default: module.CookPreview })));

const mainPages = [
  { id: 'overview', label: t('خانه', 'Home'), icon: House },
  { id: 'pantry', label: t('موجودی', 'Pantry'), icon: Package },
  { id: 'shopping', label: t('لیست خرید', 'Shopping'), icon: ShoppingBasket },
  { id: 'expenses', label: t('هزینه‌ها', 'Expenses'), icon: WalletCards },
  { id: 'recipes', label: t('پیشنهاد غذا', 'Cook'), icon: ChefHat },
] as const;
const morePages = ([
  { id: 'household', label: t('قبض‌های خانه', 'Household bills'), icon: ReceiptText, enabled: features.household },
] as const).filter(item => item.enabled);
const pages = [...mainPages, ...morePages];
const ForwardArrow = isEnglish ? ArrowRight : ArrowLeft;
const ForwardChevron = isEnglish ? ChevronRight : ChevronLeft;
const brand = t('آشپزخانه', 'Kitchen');

const numbers = new Intl.NumberFormat(locale);
const dateFormat = new Intl.DateTimeFormat(isEnglish ? locale : 'fa-IR-u-ca-persian', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
});

function currentPage(): KitchenPage {
  const hash = location.hash.slice(1);
  // Bookmarks of the earlier meal planner page open its replacement.
  return pages.find(({ id }) => id === (hash === 'plan' ? 'recipes' : hash))?.id ?? 'overview';
}

function messageFor(error: unknown) {
  return error instanceof Error ? message(error.message) : t('این تغییر ذخیره نشد. دوباره تلاش کنید.', 'Could not save your changes. Try again.');
}

function displayDate(date: string) {
  return dateFormat.format(new Date(`${date}T12:00:00Z`));
}

function PageLink({ page, children, className }: {
  page: KitchenPage;
  children: ReactNode;
  className?: string;
}) {
  return <a href={`#${page}`} className={className}>{children}<ForwardArrow size={16} aria-hidden="true" /></a>;
}

function Navigation({ page }: { page: KitchenPage }) {
  const menu = useRef<HTMLDialogElement>(null);
  const activeExtra = morePages.some(item => item.id === page);
  useEffect(() => { menu.current?.close(); }, [page]);
  return (
    <>
      <nav aria-label={t('صفحه‌های آشپزخانه', 'Kitchen pages')} className="app-nav">
        {pages.map(({ id, label: title, icon: Icon }, index) => (
          <a key={id} href={`#${id}`} aria-current={id === page ? 'page' : undefined}
            className={index >= mainPages.length && morePages.length > 1 ? 'app-nav__extra' : undefined}>
            <Icon size={21} strokeWidth={1.8} aria-hidden="true" /><span>{title}</span>
          </a>
        ))}
        {morePages.length > 1 && (
          <button type="button" className="app-nav__more" aria-haspopup="dialog" aria-controls="app-more"
            data-active={activeExtra} onClick={() => menu.current?.showModal()}>
            <Ellipsis size={21} aria-hidden="true" /><span>{t('بیشتر', 'More')}</span>
          </button>
        )}
      </nav>
      {morePages.length > 1 && (
        <dialog id="app-more" className="add-dialog app-more" ref={menu} aria-labelledby="app-more-title"
          onClick={event => { if (event.target === event.currentTarget) menu.current?.close(); }}>
          <div className="add-dialog__content">
            <header className="add-dialog__header">
              <h2 id="app-more-title">{t('بیشتر', 'More')}</h2>
              <button className="icon-button" type="button" onClick={() => menu.current?.close()} aria-label={t('بستن', 'Close')}><X size={22} /></button>
            </header>
            <nav aria-label={t('صفحه‌های دیگر', 'More pages')}>
              {morePages.map(({ id, label: title, icon: Icon }) => (
                <a key={id} href={`#${id}`} aria-current={id === page ? 'page' : undefined} onClick={() => menu.current?.close()}>
                  <Icon size={21} aria-hidden="true" />{title}<ForwardChevron size={17} aria-hidden="true" />
                </a>
              ))}
            </nav>
          </div>
        </dialog>
      )}
    </>
  );
}

function LanguageControl({ inbox }: { inbox: ReturnType<typeof useTelegram> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<LanguageSettings>(settings);
  const [failed, setFailed] = useState(false);
  const languages = [{ value: 'fa', title: 'فارسی' }, { value: 'en', title: 'English' }] as const;
  const title = t('تنظیمات', 'Settings');
  const itemDisplay = draft.items === 'auto' ? draft.ui : draft.items;

  function open() {
    setDraft(settings);
    setFailed(false);
    dialog.current?.showModal();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.ui === settings.ui && draft.items === settings.items && draft.pictures === settings.pictures) {
      dialog.current?.close();
      return;
    }
    try {
      saveSettings(draft);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <button type="button" className="button app-language" title={title} aria-label={title}
        aria-haspopup="dialog" aria-controls="app-language-dialog" onClick={open}>
        <Settings size={20} aria-hidden="true" /><span>{t('تنظیمات', 'Settings')}</span>
      </button>
      <dialog ref={dialog} id="app-language-dialog" className="add-dialog" aria-labelledby="language-title"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <form className="add-dialog__content language-settings" onSubmit={save}>
          <header className="add-dialog__header">
            <h2 id="language-title"><Settings size={22} aria-hidden="true" />{t('تنظیمات', 'Settings')}</h2>
            <button className="icon-button" type="button" onClick={() => dialog.current?.close()} aria-label={t('بستن', 'Close')}><X size={22} /></button>
          </header>
          <fieldset>
            <legend>{t('زبان برنامه', 'App language')}</legend>
            <div className="language-settings__options">
              {languages.map(({ value, title }) => (
                <label key={value}>
                  <input type="radio" name="ui" value={value} checked={draft.ui === value}
                    onChange={() => setDraft({ ...draft, ui: value })} />
                  <bdi lang={value}>{title}</bdi>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('زبان نام کالاها', 'Item names')}</legend>
            <div className="language-settings__options">
              <label>
                <input type="radio" name="items" value="auto" checked={draft.items === 'auto'}
                  onChange={() => setDraft({ ...draft, items: 'auto' })} />
                {t('همان زبان برنامه', 'Match app')}
              </label>
              {languages.map(({ value, title }) => (
                <label key={value}>
                  <input type="radio" name="items" value={value} checked={draft.items === value}
                    onChange={() => setDraft({ ...draft, items: value })} />
                  <bdi lang={value}>{title}</bdi>
                </label>
              ))}
            </div>
            <p className="language-settings__example" aria-live="polite">
              {t('نمونه', 'Example')} · <bdi lang={itemDisplay}>{productLabel('گوجه خشک', itemDisplay)}</bdi>
            </p>
          </fieldset>
          <fieldset>
            <legend>{t('تصویر کالاها', 'Item pictures')}</legend>
            <div className="language-settings__options">
              <label>
                <input type="checkbox" checked={draft.pictures} onChange={event => setDraft({ ...draft, pictures: event.target.checked })} />
                {t('نمایش ایموجی کنار نام کالا', 'Show an emoji beside each item')}
              </label>
            </div>
          </fieldset>
          {failed && <p className="field-error" role="alert">{t('ذخیره نشد. ذخیره‌سازی مرورگر را فعال کنید و دوباره تلاش کنید.', 'Allow browser storage and try again.')}</p>}
          <button className="button button--primary" type="submit">
            <Check size={18} aria-hidden="true" />{t('ذخیرهٔ تنظیمات', 'Save settings')}
            {draft.ui !== settings.ui && <bdi lang={draft.ui}>· {draft.ui === 'en' ? 'Save settings' : 'ذخیرهٔ تنظیمات'}</bdi>}
          </button>
          {inbox.data?.enabled !== false && <TelegramSettings inbox={inbox} onOpen={() => { dialog.current?.close(); inbox.show(); }} />}
          <Members />
        </form>
      </dialog>
    </>
  );
}

function CookPage({ state, addToList, mutate }: { state?: KitchenState; addToList: AddToList; mutate: Mutate }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <div className="add-dialog__switch cook-switch" role="group" aria-label={t('کدام غذاها', 'Which dishes')}>
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>{t('با موجودی خانه', 'From our pantry')}</button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>{t('همهٔ دستورها', 'All recipes')}</button>
      </div>
      {all ? <Recipes mutate={mutate} />
        : state ? <Cook state={state} addToList={addToList} mutate={mutate} />
          : <p className="app-status" role="status">{t('در حال بارگیری…', 'Loading…')}</p>}
    </>
  );
}

function Overview({ state, addToList, mutate }: { state: KitchenState; addToList: AddToList; mutate: Mutate }) {
  const shopping = state.shopping
    .flatMap(section => section.groups.flatMap(group => group.items).concat(section.items))
    .filter(item => !item.done)
    .sort((a, b) => Number(b.starred) - Number(a.starred));

  return (
    <div className="dashboard">
      <header className="dashboard-hero">
        <img src="/media/pantry-hero.webp" alt="" width="1536" height="1024" />
        <div>
          <h1>{t('خانه', 'Home')}</h1>
          <p><time dateTime={state.today}>{displayDate(state.today)}</time></p>
        </div>
      </header>

      <div className="dashboard-grid">
        <section className="dashboard-card" aria-labelledby="use-soon-title">
          <header className="dashboard-card__header">
            <h2 id="use-soon-title">{t('رو به انقضا', 'Use these first')}</h2>
            <PageLink page="pantry" className="dashboard-card__link">{t('موجودی', 'Pantry')}</PageLink>
          </header>
          {state.expiring.length ? (
            <ul className="dashboard-list">
              {state.expiring.slice(0, 6).map(item => (
                <li key={item.id ?? `${item.section}/${item.name}/${item.due}`}>
                  <Picture name={item.name} section={item.section} />
                  <strong><bdi>{productLabel(item.name)}</bdi></strong>
                  <span className={`dashboard-chip ${item.days <= 0 ? 'dashboard-chip--urgent' : ''}`}>
                    {item.days < 0 ? t('گذشته', 'Past date') : item.days === 0 ? t('امروز', 'Today') : `${numbers.format(item.days)} ${t('روز', item.days === 1 ? 'day' : 'days')}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="dashboard-empty">{t('چیزی نزدیک تاریخ مصرف نیست.', 'Nothing is due soon.')}</p>}
        </section>

        <section className="dashboard-card" aria-labelledby="shopping-preview-title">
          <header className="dashboard-card__header">
            <h2 id="shopping-preview-title">{t('در انتظار خرید', 'To buy')}</h2>
            <PageLink page="shopping" className="dashboard-card__link">{shopping.length > 6 ? t(`هر ${numbers.format(shopping.length)} قلم`, `All ${shopping.length} items`) : t('لیست خرید', 'Shopping list')}</PageLink>
          </header>
          <ShoppingAdd addToList={addToList} categories={state.shopGroups} />
          {shopping.length > 0 && (
            <ul className="dashboard-list">
              {shopping.slice(0, 6).map(item => (
                <li key={item.id}>
                  <Picture name={item.label} section={item.group} />
                  <strong><bdi>{productLabel(item.label)}</bdi></strong>
                  {item.starred && <span className="dashboard-chip">{t('ضروری', 'Essential')}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <Suspense fallback={null}><CookPreview state={state} addToList={addToList} mutate={mutate} /></Suspense>
    </div>
  );
}

function AddDialog({ state, mutate, section, onClose, onJson, refresh }: {
  state: KitchenState; mutate: Mutate; section?: string; onClose: () => void; onJson: () => void; refresh: (name: string) => Promise<void>;
}) {
  // null is the form for one item; the others are the quick ways in.
  const [quick, setQuick] = useState<{ mode: 'list' | 'voice' | 'photo'; file?: File; key: number } | null>(null);
  const opened = useRef(0);
  const photo = useRef<HTMLInputElement>(null);
  const open = (mode: 'list' | 'voice' | 'photo', file?: File) => setQuick({ mode, file, key: ++opened.current });
  const dialog = useRef<HTMLDialogElement>(null);
  const [requiresCategory, requireCategory] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const saved = useRef(false);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => { if (modal?.open) modal.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    saving.current = true;
    setPending(true);
    setError('');
    try {
      if (!saved.current) {
        const response = await runOperation({
          op: 'inv.add', name: value('name'), section: value('section') || undefined,
          details: value('details') || undefined, priceCents: value('price') ? parseChf(value('price')) : undefined,
          props: { مقدار: value('quantity'), مصرف: value('useBy'), خرید: value('purchasedOn') },
        });
        if (response.result?.needsCategory) {
          requireCategory(true);
          dialog.current?.querySelector('select')?.focus();
          return;
        }
        saved.current = true;
      }
      await refresh(value('name'));
      onClose();
    } catch (cause) {
      setError(saved.current ? t('ذخیره شد، ولی لیست تازه نشد. دوباره تلاش کنید.', 'Item saved. Try reloading the list.') : messageFor(cause));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <dialog ref={dialog} className="add-dialog" aria-labelledby="add-title" onCancel={event => {
      event.preventDefault();
      if (!saving.current) onClose();
    }} onClick={event => { if (event.target === event.currentTarget && !saving.current) onClose(); }}>
      <div className="add-dialog__content">
        <header className="add-dialog__header">
          <h2 id="add-title">{section ? t(`افزودن به ${section}`, `Add to ${label(section)}`) : t('افزودن به موجودی', 'Add to pantry')}</h2>
          <button className="icon-button" type="button" disabled={pending} onClick={onClose} aria-label={t('بستن', 'Close')}><X size={22} /></button>
        </header>
        <div className="add-dialog__switch add-dialog__methods" role="group" aria-label={t('روش افزودن', 'How to add')}>
          <button type="button" aria-pressed={!quick} disabled={pending} onClick={() => setQuick(null)}><Pencil size={19} aria-hidden="true" />{t('یک قلم', 'One item')}</button>
          <button type="button" aria-pressed={quick?.mode === 'list'} disabled={pending} onClick={() => { if (quick?.mode !== 'list') open('list'); }}><List size={19} aria-hidden="true" />{t('چند قلم', 'Several')}</button>
          <button type="button" aria-pressed={quick?.mode === 'voice'} disabled={pending} onClick={() => { if (quick?.mode !== 'voice') open('voice'); }}><Mic size={19} aria-hidden="true" />{t('صدا', 'Voice')}</button>
          <button type="button" aria-pressed={quick?.mode === 'photo'} disabled={pending} onClick={() => photo.current?.click()}><Camera size={19} aria-hidden="true" />{t('فیش', 'Receipt')}</button>
          <button type="button" disabled={pending} onClick={onJson}><FileJson size={19} aria-hidden="true" />JSON</button>
          <input hidden type="file" ref={photo} accept="image/jpeg,image/png,image/webp" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) open('photo', file);
          }} />
        </div>
        {quick ? <div className="workbench"><Suspense fallback={<p role="status">{t('در حال بارگیری…', 'Loading…')}</p>}>
          <PantryQuickAdd key={quick.key} mode={quick.mode} file={quick.file} busy={pending} section={section} onSaved={onClose} mutate={async (...args) => {
            if (saving.current) return false;
            saving.current = true;
            setPending(true);
            try {
              return await mutate(...args);
            } finally {
              saving.current = false;
              setPending(false);
            }
          }} />
        </Suspense></div> : <form className="add-form" onSubmit={submit}>
          <label>{t('نام', 'Name')}<input autoFocus name="name" required maxLength={200} readOnly={pending} placeholder={t('مثلاً پاستا', 'e.g. Pasta')} dir="auto" /></label>
          <label>{t('مقدار', 'Quantity')}<input name="quantity" maxLength={80} readOnly={pending} placeholder={t('مثلاً ۲ بسته', 'e.g. 2 packs')} dir="auto" /></label>
          <label>
            {t('دسته', 'Category')}
            <select name="section" defaultValue={section ?? ''} required={requiresCategory}>
              <option value="" disabled={requiresCategory}>{requiresCategory ? t('انتخاب کنید', 'Choose one') : t('خودکار', 'Automatic')}</option>
              {state.inventorySections.map(title => <option key={title} value={title}>{label(title)}</option>)}
            </select>
          </label>
          {requiresCategory && <p className="field-hint" role="status">{t('این کالا شناخته نشد. دسته‌اش را انتخاب کنید تا دفعهٔ بعد خودکار تشخیص داده شود.', 'Choose a category once. Kitchen will remember it for this item.')}</p>}
          <details className="add-form__more">
            <summary>{t('مشخصات، قیمت و تاریخ', 'Details, price and dates')}</summary>
            <div className="add-form">
              <label>{t('مشخصات', 'Details')}<input name="details" maxLength={800} readOnly={pending} placeholder={t('برند، وزن یا نوع', 'Brand, weight or type')} dir="auto" /></label>
              <label>{t('قیمت به فرانک', 'Price in CHF')}<input name="price" inputMode="decimal" readOnly={pending} placeholder="4.80" dir="ltr" /></label>
              <div className="add-form__columns">
                <label>{t('تاریخ مصرف', 'Use by')}<input name="useBy" type="date" min="1700-01-01" readOnly={pending} /></label>
                <label>{t('تاریخ خرید', 'Purchase date')}<input name="purchasedOn" type="date" min="1700-01-01" readOnly={pending} /></label>
              </div>
            </div>
          </details>
          {error && <p className="field-error" role="alert">{error}</p>}
          <button className="button button--primary" type="submit" disabled={pending}>{t('ذخیره', 'Save')}</button>
        </form>}
      </div>
    </dialog>
  );
}

export function App() {
  const [page, setPage] = useState(currentPage);
  const [state, setState] = useState<KitchenState>();
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState<{ tone: 'error' | 'ok'; text: string; undo?: Operation }>();
  // Open when set; a section preselects where the item goes.
  const [add, setAdd] = useState<{ section?: string } | null>(null);
  const [purchaseImportOpen, setPurchaseImportOpen] = useState<false | 'manual' | 'json'>(false);
  const [telegramPhoto, setTelegramPhoto] = useState<TelegramPhoto>();
  const inbox = useTelegram();
  const [purchasesVersion, setPurchasesVersion] = useState(0);
  const newestLoad = useRef(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const version = ++newestLoad.current;
    const data = await getKitchen(signal);
    if (version === newestLoad.current) {
      setState(data);
      setLoadError('');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal).catch(error => { if (!controller.signal.aborted) setLoadError(messageFor(error)); });
    function handlePage() {
      setPage(currentPage());
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', handlePage);
    return () => { controller.abort(); window.removeEventListener('hashchange', handlePage); };
  }, [refresh]);

  useEffect(() => {
    const title = pages.find(item => item.id === page)?.label;
    document.title = page === 'overview' ? brand : `${title} | ${brand}`;
  }, [page]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const mutate: Mutate = useCallback(async (payload, done) => {
    try {
      const response = await runOperation(payload);
      if (response.result?.needsCategory) throw new Error(t('لطفاً دستهٔ این قلم را انتخاب کنید.', 'Choose a category for this item.'));
    } catch (error) {
      setToast({ tone: 'error', text: messageFor(error) });
      return false;
    }

    if (payload.op.startsWith('inv.') || payload.op.startsWith('shop.') || payload.op === 'purchase.import') {
      try {
        await refresh();
      } catch {
        setToast({ tone: 'error', text: t('تغییر ذخیره شد. برای دیدن آن، صفحه را دوباره بارگیری کنید.', 'Change saved. Reload the page to see it.') });
        return true;
      }
    }
    setToast({ tone: 'ok', text: done?.text ?? t('ذخیره شد.', 'Changes saved.'), undo: done?.undo });
    return true;
  }, [refresh]);
  const addToList: AddToList = useCallback(async (name, group) => {
    let finished = false;
    try {
      const response = await runOperation({ op: 'shop.add', text: name, group });
      finished = Boolean(response.result?.finished);
      if (response.result?.needsCategory) return 'category';
      await refresh();
    } catch (error) {
      setToast({ tone: 'error', text: messageFor(error) });
      return 'failed';
    }
    setToast({ tone: 'ok', text: finished
      ? t(`${productLabel(name)} به لیست خرید رفت و از موجودی برداشته شد.`, `${productLabel(name)} added to your shopping list and removed from the pantry.`)
      : t(`${productLabel(name)} به لیست خرید اضافه شد.`, `${productLabel(name)} added to your shopping list.`) });
    return 'saved';
  }, [refresh]);
  const openPurchaseImport = () => setPurchaseImportOpen('manual');
  const kitchenPage = page === 'overview' || page === 'pantry' || page === 'shopping' || page === 'household';

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content" onClick={event => {
        event.preventDefault();
        document.getElementById('main-content')?.focus();
      }}>{t('رفتن به محتوای اصلی', 'Skip to content')}</a>

      <aside className="app-sidebar">
        <a href="#overview" className="app-brand" aria-label={t('خانهٔ آشپزخانه', 'Kitchen home')}>
          <span className="app-brand__mark"><Leaf size={24} strokeWidth={1.8} aria-hidden="true" /></span>
          <span>{brand}</span>
        </a>

        <Navigation page={page} />

      </aside>

      <div className="app-workspace">
        <header className="app-top">
          <a href="#overview" className="mobile-brand"><Leaf size={23} aria-hidden="true" /> {brand}</a>
          {inbox.count > 0 && (
            <button type="button" className="button app-inbox" aria-haspopup="dialog" onClick={inbox.show}
              aria-label={t(`${numbers.format(inbox.count)} فیش تلگرام`, `${numbers.format(inbox.count)} pending Telegram receipts`)}>
              <Send size={18} aria-hidden="true" /><span>{numbers.format(inbox.count)}</span>
            </button>
          )}
          <LanguageControl inbox={inbox} />
        </header>

        <main id="main-content" tabIndex={-1} className="app-content">
          {kitchenPage && !state && (
            <div className="app-status" role={loadError ? 'alert' : 'status'}>
              {loadError ? <><CircleAlert aria-hidden="true" /><p>{loadError}</p><button className="button button--primary" onClick={() => { setLoadError(''); refresh().catch(error => setLoadError(messageFor(error))); }}>{t('تلاش دوباره', 'Try again')}</button></> : <p>{t('در حال بارگیری آشپزخانه…', 'Loading your kitchen…')}</p>}
            </div>
          )}
          {page === 'overview' && state && <Overview state={state} addToList={addToList} mutate={mutate} />}
          <Suspense fallback={<p className="app-status" role="status">{t('در حال بارگیری…', 'Loading…')}</p>}>
            {page === 'pantry' && state && <Pantry state={state} openAdd={section => setAdd({ section })} mutate={mutate} addToList={addToList} />}
            {page === 'shopping' && state && <Shopping state={state} addToList={addToList} mutate={mutate} openPurchaseImport={openPurchaseImport} />}
            {page === 'expenses' && <Expenses mutate={mutate} today={state?.today} purchasesVersion={purchasesVersion} />}
            {page === 'recipes' && <CookPage state={state} addToList={addToList} mutate={mutate} />}
            {features.household && page === 'household' && state && <Household today={state.today} />}
          </Suspense>
        </main>
      </div>

      {add && state && <AddDialog state={state} mutate={mutate} section={add.section} onClose={() => setAdd(null)} onJson={() => { setAdd(null); setPurchaseImportOpen('json'); }} refresh={async name => {
        await refresh();
        setToast({ tone: 'ok', text: t(`${productLabel(name)} به موجودی اضافه شد.`, `${productLabel(name)} added to your pantry.`) });
      }} />}
      {inbox.open && !purchaseImportOpen && !telegramPhoto && !add && <TelegramInbox inbox={inbox} onPhoto={photo => {
        inbox.close();
        setTelegramPhoto(photo);
      }} />}
      <Suspense fallback={null}>
        {(purchaseImportOpen || telegramPhoto) && <PurchaseImport
          telegramPhoto={telegramPhoto}
          start={purchaseImportOpen || 'manual'}
          today={state?.today}
          inventorySections={state?.inventorySections}
          onClose={() => { setPurchaseImportOpen(false); setTelegramPhoto(undefined); }}
          onPurchaseImported={async () => {
            setPurchasesVersion(value => value + 1);
            if (telegramPhoto) void inbox.refresh();
            await refresh();
          }}
        />}
      </Suspense>
      <div className="app-toast-region" aria-live="polite">
        {toast && <div className={`app-toast app-toast--${toast.tone}`}>
          {toast.tone === 'error' ? <CircleAlert size={20} aria-hidden="true" /> : <Check size={20} aria-hidden="true" />}
          {toast.text}
          {toast.undo && <button type="button" className="app-toast__undo" onClick={() => void mutate(toast.undo!)}>{t('برگردان', 'Undo')}</button>}
          <button type="button" className="icon-button" onClick={() => setToast(undefined)} aria-label={t('بستن پیام', 'Dismiss message')}><X size={18} /></button>
        </div>}
      </div>
    </div>
  );
}
