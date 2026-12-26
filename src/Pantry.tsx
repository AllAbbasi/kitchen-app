import { AlertTriangle, BatteryLow, Check, ClipboardCopy, Package, PackageCheck, Pencil, Plus, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { productKey } from '../catalogue/items.mjs';
import { groupShelves, inventoryText, isFoodSection, packQuantities } from '../catalogue/pantry-list.mjs';
import { productAge, sortItems } from '../catalogue/sort.mjs';
import { finishedItems } from '../catalogue/stock-activity.mjs';
import { chfInput, combineItemDetails, formatChf, isoDateInput, parseChf, searchItemText } from './item-display';
import { label, locale, message, productLabel, t } from './language';
import { Picture } from './Picture';
import { SortSelect, useSortOrder } from './SortSelect';
import type { AddToList, InventoryItem, KitchenState, Mutate } from './types';
import './pantry.css';

type PantryProps = {
  state: KitchenState;
  mutate: Mutate;
  openAdd: (section?: string) => void;
  addToList: AddToList;
};
type Product = { key: string; name: string; low: boolean; packs: InventoryItem[]; section: string };
type View = 'all' | 'low' | 'expiring' | 'finished';
// Without a pack, the dialog covers the whole product.
type Dialog = { type: 'edit' | 'finish'; product: Product; pack?: InventoryItem };

const views = [
  { id: 'all', label: t('همه', 'All') },
  { id: 'expiring', label: t('رو به انقضا', 'Use soon') },
  { id: 'low', label: t('کم', 'Running low') },
  { id: 'finished', label: t('تمام‌شده', 'Finished') },
] as const;

const packFields = [
  { name: 'مقدار', label: t('مقدار', 'Quantity'), placeholder: t('مثلاً ۲ بسته', 'e.g. 2 packs') },
  { name: 'جزئیات', label: t('مشخصات', 'Details'), placeholder: t('برند، وزن یا نوع', 'Brand, weight or type') },
  { name: 'مصرف', label: t('تاریخ مصرف', 'Use by'), date: true },
  { name: 'انقضا', label: t('تاریخ انقضا', 'Expiry date'), date: true },
  { name: 'خرید', label: t('تاریخ خرید', 'Purchase date'), date: true },
  { name: 'یادداشت', label: t('یادداشت', 'Notes') },
] as const;

const numerals = new Intl.NumberFormat(locale);

export function itemCount(count: number) {
  return `${numerals.format(count)} ${t('قلم', count === 1 ? 'item' : 'items')}`;
}

export function WorkbenchDialog({ title, close, busy, children }: {
  title: string;
  close: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      className="workbench-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="workbench-dialog-head">
        <h2>{label(title)}</h2>
        <button aria-label={t('بستن', 'Close')} className="workbench-icon-button" onClick={close} disabled={busy} type="button">
          <X size={19} aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function stockText(item: InventoryItem, key: string) {
  return String(item.props[key] ?? '');
}

function dueLabel(days: number) {
  if (days < 0) return t('تاریخش گذشته', 'Past date');
  if (days === 0) return t('امروز مصرف شود', 'Use today');
  return t(`${numerals.format(days)} روز مانده`, days === 1 ? '1 day left' : `${days} days left`);
}

function DuePill({ days }: { days?: number }) {
  if (days === undefined) return null;
  return <span className="workbench-pill workbench-pill--warm"><AlertTriangle size={13} aria-hidden="true" />{dueLabel(days)}</span>;
}

function Pack({ item, days, busy, onEdit, onFinish }: {
  item: InventoryItem; days?: number; busy: boolean; onEdit?: () => void; onFinish?: () => void;
}) {
  const what = combineItemDetails(stockText(item, 'مقدار'), item.details, stockText(item, 'یادداشت'));
  const useBy = stockText(item, 'مصرف') || stockText(item, 'انقضا');
  const facts = [
    item.purchasedOn && t(`خرید ${item.purchasedOn}`, `Bought ${item.purchasedOn}`),
    item.priceCents != null && formatChf(item.priceCents),
    useBy && t(`مصرف تا ${useBy}`, `Use by ${useBy}`),
  ].filter(Boolean);
  return (
    <li className="pantry-pack">
      <div className="workbench-item">
        <span><bdi>{what || t('بدون مشخصات', 'No details')}</bdi></span>
        {facts.length > 0 && <div className="workbench-item-meta">{facts.map(fact => <span key={String(fact)}><bdi>{fact}</bdi></span>)}</div>}
        {onFinish && <DuePill days={days} />}
      </div>
      {onFinish && onEdit && (
        <div className="workbench-row-actions">
          <button type="button" className="stock-button stock-button--finished" disabled={busy} onClick={onFinish}
            aria-label={t('این بسته تمام شد', 'This pack is finished')} title={t('این بسته تمام شد', 'This pack is finished')}><PackageCheck size={18} aria-hidden="true" /></button>
          <button type="button" className="workbench-icon-button" disabled={busy} onClick={onEdit} aria-label={t('ویرایش این بسته', 'Edit this pack')} title={t('ویرایش این بسته', 'Edit this pack')}>
            <Pencil size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

function ProductRow({ product, daysToDue, busy, onEdit, onFinish, onLow }: {
  product: Product;
  daysToDue: (item: InventoryItem) => number | undefined;
  busy: boolean;
  onEdit: (pack?: InventoryItem) => void;
  onFinish: (pack?: InventoryItem) => void;
  onLow: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { packs, low } = product;
  const name = productLabel(product.name);
  const many = packs.length > 1;
  const due = packs.map(daysToDue).filter(days => days !== undefined);
  const amount = packQuantities(packs);

  return (
    <li className="pantry-product">
      <div className="workbench-row">
        <button type="button" className="pantry-product-open" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
          <Picture name={product.name} section={product.section} />
          <span className="workbench-item">
            <strong><bdi>{name}</bdi>{many && <span className="workbench-pill workbench-pill--sage">{t(`${numerals.format(packs.length)} بسته`, `${packs.length} packs`)}</span>}</strong>
            {amount && <span className="workbench-item-meta"><bdi>{amount}</bdi></span>}
            {due.length > 0 && <DuePill days={Math.min(...due)} />}
          </span>
        </button>
        <div className="workbench-row-actions">
          <button type="button" disabled={busy} className="stock-button stock-button--low" aria-pressed={low} onClick={onLow}
            aria-label={`${t('رو به اتمام', 'Running low')} · ${name}`}
            title={low ? t('دیگر کم نیست', 'No longer low') : t('رو به اتمام است؛ افزودن به لیست خرید', 'Running low, add to shopping list')}><BatteryLow size={20} aria-hidden="true" /></button>
          <button type="button" disabled={busy} className="stock-button stock-button--finished" onClick={() => onFinish()}
            aria-label={`${t('تمام شد', 'Finished')} · ${name}`} title={t('تمام شد', 'Finished')}><PackageCheck size={19} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="pantry-panel" id={panel} hidden={!open}>
        <ul className="pantry-packs">
          {packs.map(item => <Pack key={item.id} item={item} days={daysToDue(item)} busy={busy}
            onEdit={many ? () => onEdit(item) : undefined} onFinish={many ? () => onFinish(item) : undefined} />)}
        </ul>
        <button type="button" disabled={busy} className="workbench-button workbench-button--quiet" onClick={() => onEdit()}>
          <Pencil size={15} aria-hidden="true" />{t('ویرایش و تغییر دسته', 'Edit or change category')}
        </button>
      </div>
    </li>
  );
}

function Shelves({ sections, onAdd, children }: {
  sections: { title: string; products: Product[] }[]; onAdd: (section: string) => void; children: (product: Product) => ReactNode;
}) {
  // Two columns filled in turn keep the most important shelves at the top of both.
  const card = ({ title, products }: typeof sections[number], index: number) => (
    <section className="workbench-card" key={title} aria-label={label(title)} style={{ order: index }}>
      <div className="workbench-card-head">
        <h2>{label(title)}</h2>
        <span className="workbench-count">{numerals.format(products.length)}</span>
        <button type="button" className="workbench-icon-button category-add" onClick={() => onAdd(title)}
          aria-label={t(`افزودن به ${title}`, `Add to ${label(title)}`)} title={t(`افزودن به ${title}`, `Add to ${label(title)}`)}>
          <Plus size={17} aria-hidden="true" />
        </button>
      </div>
      <ul className="workbench-list">{products.map(children)}</ul>
    </section>
  );
  const cards = sections.map(card);
  return (
    <div className="pantry-shelves">
      <div>{cards.filter((_, index) => index % 2 === 0)}</div>
      <div>{cards.filter((_, index) => index % 2 === 1)}</div>
    </div>
  );
}

export function DepletedList({ items, onAdd, activeItems }: {
  items: KitchenState['depleted']['active']; onAdd: (name: string, section: string) => void; activeItems: Set<string>;
}) {
  return (
    <ul className="workbench-list">
      {items.map(({ name, props, section }, index) => (
        <li className="workbench-row workbench-compact-row" key={`${section}:${name}:${props['تاریخ']}:${index}`}>
          <Picture name={name} section={section} />
          <div className="workbench-item"><strong><bdi>{productLabel(name)}</bdi></strong></div>
          {activeItems.has(productKey(name)) ? (
            <span className="workbench-pill workbench-pill--sage">{t('در لیست خرید', 'On list')}</span>
          ) : (
            <button type="button" className="workbench-icon-button workbench-icon-button--add" onClick={() => onAdd(name, section)}
              aria-label={t(`افزودن ${productLabel(name)} به لیست خرید`, `Add ${productLabel(name)} to shopping list`)} title={t('افزودن به لیست خرید', 'Add to shopping list')}><Plus size={18} aria-hidden="true" /></button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Pantry({ state, mutate, openAdd, addToList }: PantryProps) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View>('all');
  const [order, setOrder] = useSortOrder();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyText, setCopyText] = useState('');
  // Shelves left out of the copy; null while the chooser is closed.
  const [leftOut, setLeftOut] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const activeRequest = useRef(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const search = searchItemText(query);
  const due = new Map(state.expiring.map(({ id, days }) => [id, days]));
  const daysToDue = (item: InventoryItem) => due.get(item.id);
  const matches = (...values: unknown[]) => !search || searchItemText(values.join(' ')).includes(search);
  const arrange = <Item extends Pick<Product, 'name' | 'packs'>>(list: Item[]) =>
    sortItems(list, order, { locale, name: product => productLabel(product.name), age: productAge });
  const shelves: { title: string; products: Product[] }[] = groupShelves(state.inventory)
    .map(({ title, products }) => ({ title, products: arrange(products) }));
  const products = shelves.flatMap(shelf => shelf.products);
  const expiring = (product: Product) => product.packs.some(pack => daysToDue(pack) !== undefined);
  const depleted = finishedItems(state);
  const finished = sortItems(depleted.filter(item => matches(item.name, productLabel(item.name))), order, {
    locale, name: item => productLabel(item.name), age: item => ({ date: String(item.props['تاریخ'] ?? ''), id: 0 }),
  });
  const listed = new Set(state.shopping.flatMap(section => [section.items, ...section.groups.map(group => group.items)])
    .flat().filter(item => !item.done).map(item => productKey(item.label || item.text)));
  const counts = {
    all: products.length, low: products.filter(product => product.low).length,
    expiring: products.filter(expiring).length, finished: depleted.length,
  };
  const visible = view === 'finished' ? [] : shelves.map(({ title, products }) => ({
    title,
    products: products.filter(product => (view !== 'low' || product.low) && (view !== 'expiring' || expiring(product)) &&
      matches(product.name, productLabel(product.name), title,
        ...product.packs.flatMap(pack => [pack.details, ...Object.values(pack.props)]))),
  })).filter(({ products }) => products.length > 0);
  const food = visible.filter(({ title }) => isFoodSection(title));
  const home = visible.filter(({ title }) => !isFoodSection(title));

  async function update(...args: Parameters<Mutate>) {
    if (activeRequest.current) return false;
    activeRequest.current = true;
    setDialogError('');
    setBusy(true);
    try {
      return await mutate(...args);
    } finally {
      activeRequest.current = false;
      setBusy(false);
    }
  }

  function openDialog(next: Dialog) {
    setDialogError('');
    setDialog(next);
  }

  const stocked = shelves.filter(shelf => shelf.products.length);
  const copyShelves = [...stocked.filter(shelf => isFoodSection(shelf.title)), ...stocked.filter(shelf => !isFoodSection(shelf.title))];
  const chosen = new Set(copyShelves.map(shelf => shelf.title).filter(title => !leftOut?.has(title)));
  const chosenCount = copyShelves.reduce((total, shelf) => total + (chosen.has(shelf.title) ? shelf.products.length : 0), 0);

  function closeCopy() {
    setLeftOut(null);
    setCopyText('');
  }

  function toggleShelf(title: string) {
    const next = new Set(leftOut);
    if (!next.delete(title)) next.add(title);
    setLeftOut(next);
    setCopyText('');
  }

  async function copy() {
    const text = inventoryText(state.inventory, { title: t('موجودی خانه', 'At home'), section: label, product: productLabel, only: chosen, arrange });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      closeCopy();
    } catch {
      // Clipboard access can be blocked, so leave the text ready to select.
      setCopyText(text);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>, { product, pack }: Dialog) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? '').trim();
    const only = pack ?? (product.packs.length === 1 ? product.packs[0] : undefined);
    let priceCents: number | null | undefined;
    if (only) {
      try {
        priceCents = value('price') ? parseChf(value('price')) : null;
      } catch (error) {
        setDialogError(error instanceof Error ? message(error.message) : t('مبلغ معتبر نیست.', 'Enter a valid amount.'));
        return;
      }
      if ((only.priceCents ?? null) === priceCents) priceCents = undefined;
    }
    const props = only ? Object.fromEntries(packFields.filter(({ name }) => data.has(name) && stockText(only, name) !== value(name))
      .map(({ name }) => [name, value(name)])) : {};
    const name = value('name') === productLabel(product.name) ? undefined : value('name');
    const section = pack || value('section') === product.section ? undefined : value('section');
    const unchanged = !name && !section && priceCents === undefined && !Object.keys(props).length;
    const target = only ?? product.packs[0];
    if (unchanged || await update({ op: 'inv.set', id: target.id, all: !pack, name, section, priceCents, props },
      section ? { text: t(`${productLabel(product.name)} به «${section}» منتقل شد.`, `Moved to ${label(section)}.`) }
        : pack && name && productKey(name) !== product.key ? { text: t(`«${name}» جدا شد.`, `${name} is now listed separately.`) } : undefined)) {
      setDialog(null);
    } else {
      setDialogError(t('ذخیره نشد. دوباره امتحان کنید.', 'Could not save changes. Try again.'));
    }
  }

  async function finish({ product, pack }: Dialog, addToShopping: boolean) {
    const name = productLabel(product.name);
    const text = pack ? t(`یک بسته ${name} کم شد.`, `Finished one pack of ${name}.`)
      : addToShopping ? t(`${name} تمام شد و به لیست خرید اضافه شد.`, `${name} finished and added to your shopping list.`)
        : t(`${name} تمام شد.`, `${name} finished.`);
    if (await update({ op: 'inv.remove', id: (pack ?? product.packs[0]).id, all: !pack, addToShopping }, { text })) setDialog(null);
    else setDialogError(t('ثبت نشد. دوباره امتحان کنید.', 'Could not save changes. Try again.'));
  }

  const row = (product: Product) => (
    <ProductRow key={product.key} product={product} daysToDue={daysToDue} busy={busy}
      onEdit={pack => openDialog({ type: 'edit', product, pack })}
      onFinish={pack => openDialog({ type: 'finish', product, pack })}
      onLow={() => void update({ op: 'inv.low', id: product.packs[0].id, all: true, low: !product.low }, {
        text: product.low ? t(`${productLabel(product.name)} دیگر کم نیست.`, `${productLabel(product.name)} is no longer low.`)
          : t(`${productLabel(product.name)} به لیست خرید اضافه شد.`, `${productLabel(product.name)} added to your shopping list.`),
      })} />
  );

  const editing = dialog?.type === 'edit' ? dialog : null;
  const editedPack = editing && (editing.pack ?? (editing.product.packs.length === 1 ? editing.product.packs[0] : undefined));
  const finishing = dialog?.type === 'finish' ? dialog : null;

  return (
    <section className="workbench" aria-labelledby="pantry-heading">
      <header className="workbench-heading pantry-heading">
        <h1 id="pantry-heading">{t('موجودی', 'Pantry')}</h1>
        <div className="pantry-add-actions">
          <button className="workbench-button workbench-button--quiet pantry-copy-button" type="button" disabled={!products.length} onClick={() => setLeftOut(new Set())}
            title={t('کپی فهرست موجودی', 'Copy the pantry list')}>
            {copied ? <Check size={18} aria-hidden="true" /> : <ClipboardCopy size={18} aria-hidden="true" />}
            <span aria-live="polite">{copied ? t('کپی شد', 'Copied') : t('کپی فهرست', 'Copy list')}</span>
          </button>
          <button className="workbench-button workbench-button--primary" type="button" onClick={() => openAdd()}>
            <Plus size={19} aria-hidden="true" /> {t('افزودن', 'Add')}
          </button>
        </div>
      </header>

      {leftOut && (
        <WorkbenchDialog title={t('کپی فهرست موجودی', 'Copy the pantry list')} close={closeCopy} busy={false}>
          <p className="workbench-dialog-copy">{t('دسته‌هایی را که نمی‌خواهید، بردارید.', 'Untick the shelves you want to leave out.')}</p>
          <fieldset className="pantry-copy-shelves" aria-label={t('دسته‌ها', 'Shelves')}>
            {copyShelves.map(shelf => (
              <label key={shelf.title}>
                <input type="checkbox" checked={chosen.has(shelf.title)} onChange={() => toggleShelf(shelf.title)} />
                <span>{label(shelf.title)}</span>
                <small>{numerals.format(shelf.products.length)}</small>
              </label>
            ))}
          </fieldset>
          {copyText && <textarea className="pantry-copy" readOnly rows={10} dir="auto" value={copyText} autoFocus onFocus={event => event.currentTarget.select()}
            aria-label={t('متن موجودی', 'Pantry as text')} />}
          <div className="workbench-dialog-actions pantry-copy-actions">
            <button className="workbench-button workbench-button--quiet" type="button"
              onClick={() => { setLeftOut(new Set(chosen.size ? copyShelves.map(shelf => shelf.title) : [])); setCopyText(''); }}>
              {chosen.size ? t('برداشتن همه', 'Clear all') : t('انتخاب همه', 'Select all')}
            </button>
            <button className="workbench-button workbench-button--primary" type="button" disabled={!chosenCount} onClick={() => void copy()}>
              <ClipboardCopy size={18} aria-hidden="true" />{t(`کپی ${itemCount(chosenCount)}`, `Copy ${itemCount(chosenCount)}`)}
            </button>
          </div>
        </WorkbenchDialog>
      )}

      <div className="workbench-toolbar">
        <div className="workbench-tabs" role="group" aria-label={t('نمایش', 'Show')}>
          {views.map(({ id, label }) => (
            <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>
              {label}<span>{numerals.format(counts[id])}</span>
            </button>
          ))}
        </div>
        <div className="workbench-filters">
          <SortSelect value={order} onChange={setOrder} />
          <label className="workbench-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" aria-label={t('جست‌وجو در موجودی', 'Search pantry')} placeholder={t('جست‌وجو', 'Search')} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>
      </div>

      {view === 'finished' && finished.length > 0 && (
        <section className="workbench-card" aria-label={t('تمام‌شده‌ها', 'Finished items')}>
          <DepletedList items={finished} onAdd={(name, section) => void addToList(name, section || undefined)} activeItems={listed} />
        </section>
      )}
      {food.length > 0 && <Shelves onAdd={openAdd} sections={food}>{row}</Shelves>}
      {food.length > 0 && home.length > 0 && <hr className="pantry-divider" />}
      {home.length > 0 && <Shelves onAdd={openAdd} sections={home}>{row}</Shelves>}
      {!visible.length && !(view === 'finished' && finished.length) && (
        <div className="workbench-empty workbench-card">
          <Package size={24} aria-hidden="true" />
          <h2>{products.length || view === 'finished' ? t('چیزی پیدا نشد', 'Nothing here') : t('هنوز چیزی ثبت نشده', 'Your pantry is empty')}</h2>
          {(search || view !== 'all') && <button type="button" className="workbench-button workbench-button--quiet" onClick={() => { setQuery(''); setView('all'); }}>{t('نمایش همه', 'Show all')}</button>}
        </div>
      )}

      {editing && (
        <WorkbenchDialog title={`${t('ویرایش', 'Edit')} ${productLabel(editing.product.name)}`} close={() => setDialog(null)} busy={busy}>
          <form onSubmit={(event) => void save(event, editing)}>
            <div className="workbench-form-fields">
              <label><span>{t('نام کلی', 'General name')}</span><input name="name" defaultValue={productLabel(editing.product.name)} required maxLength={200} dir="auto" readOnly={busy} />
                {editing.pack && <small>{t('با نام دیگر، این بسته جدا می‌شود.', 'A different name lists this pack separately.')}</small>}</label>
              {!editing.pack && <>
                <label><span>{t('دسته', 'Category')}</span>
                  <select name="section" defaultValue={editing.product.section} disabled={busy}>
                    {state.inventorySections.map(title => <option key={title} value={title}>{label(title)}</option>)}
                  </select>
                </label>
              </>}
              {editedPack && <>
                {packFields.filter(({ name }) => name !== 'انقضا' || stockText(editedPack, name)).map(field => {
                  const value = stockText(editedPack, field.name);
                  const isDate = 'date' in field;
                  const nativeDate = isDate && (!value || isoDateInput(value));
                  return (
                    <label key={field.name}>
                      <span>{field.label}</span>
                      <input name={field.name} type={nativeDate ? 'date' : 'text'} min={nativeDate ? '1700-01-01' : undefined} defaultValue={value}
                        placeholder={'placeholder' in field ? field.placeholder : undefined} maxLength={800} dir={isDate ? 'ltr' : 'auto'} readOnly={busy} />
                    </label>
                  );
                })}
                <label><span>{t('قیمت به فرانک', 'Price in CHF')}</span><input name="price" inputMode="decimal" defaultValue={chfInput(editedPack.priceCents)} placeholder="4.80" dir="ltr" readOnly={busy} /></label>
              </>}
            </div>
            {dialogError && <p className="workbench-dialog-error" role="alert">{dialogError}</p>}
            <div className="workbench-dialog-actions">
              <button type="submit" className="workbench-button workbench-button--primary" disabled={busy}>{t('ذخیره', 'Save')}</button>
            </div>
          </form>
        </WorkbenchDialog>
      )}
      {finishing && (
        <WorkbenchDialog title={finishing.pack ? t(`این بستهٔ ${productLabel(finishing.product.name)} تمام شد؟`, `Finished this pack of ${productLabel(finishing.product.name)}?`)
          : t(`${productLabel(finishing.product.name)} تمام شد؟`, `Out of ${productLabel(finishing.product.name)}?`)} close={() => setDialog(null)} busy={busy}>
          {finishing.pack ? <p className="workbench-dialog-copy"><bdi>{combineItemDetails(stockText(finishing.pack, 'مقدار'), finishing.pack.details)}</bdi></p>
            : finishing.product.packs.length > 1 && <p className="workbench-dialog-copy">{t(`هر ${numerals.format(finishing.product.packs.length)} بسته از موجودی حذف می‌شود.`, `This clears all ${finishing.product.packs.length} packs.`)}</p>}
          {dialogError && <p className="workbench-dialog-error" role="alert">{dialogError}</p>}
          <div className="workbench-dialog-actions pantry-finish-actions">
            {!finishing.pack && !listed.has(finishing.product.key) && (
              <button type="button" className="workbench-button workbench-button--primary" disabled={busy} onClick={() => void finish(finishing, true)}>{t('تمام شد؛ افزودن به لیست خرید', 'Finished, buy again')}</button>
            )}
            <button type="button" className="workbench-button workbench-button--quiet" disabled={busy} onClick={() => void finish(finishing, false)}>{t('تمام شد', 'Finished')}</button>
          </div>
        </WorkbenchDialog>
      )}
    </section>
  );
}
