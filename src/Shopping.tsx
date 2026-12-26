import { Check, ChevronDown, Link2, Plus, ReceiptText, ShoppingBasket, Star, Tag, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { isFoodSection } from '../catalogue/pantry-list.mjs';
import { productKey } from '../catalogue/items.mjs';
import { sortItems } from '../catalogue/sort.mjs';
import { finishedItems } from '../catalogue/stock-activity.mjs';
import { estimateList, itemStores, planTrip } from '../expenses/shopping-trip.mjs';
import { DepletedList, itemCount, WorkbenchDialog } from './Pantry';
import { ShoppingAdd } from './ShoppingAdd';
import { request } from './api';
import { chfInput, combineItemDetails, formatChf, parseChf, storeLabel } from './item-display';
import { label, locale, message, productLabel, t } from './language';
import { Picture } from './Picture';
import { SortSelect, useSortOrder } from './SortSelect';
import type { AddToList, KitchenState, Mutate, PriceReport, ProductPrice, ShoppingItem } from './types';
import './pantry.css';

type ShoppingProps = {
  state: KitchenState;
  mutate: Mutate;
  addToList: AddToList;
  openPurchaseImport: () => void;
};

const numerals = new Intl.NumberFormat(locale);

function readableName(text: string) {
  return text.replace(/\[(یادداشت|لینک)::[^\]]*\]/g, '').replace(/\s*[—–-]\s*$/, '').trim();
}

function productLink(link: string) {
  try {
    const url = new URL(link);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** What the item usually costs and where, in a few words. */
function priceText({ product, chosen, best }: ReturnType<typeof itemStores>) {
  const shops = chosen.length ? chosen : best.length ? best : (product?.stores.slice(0, 2).map(({ store }) => store) ?? []);
  return [product && t(`حدود ${formatChf(product.cents)}`, `About ${formatChf(product.cents)}`), shops.map(storeLabel).join(t('، ', ', '))]
    .filter(value => value !== undefined && value !== '') as string[];
}

function ShoppingRow({ item, name, price, busy, onBought, onOpen, onStar, onRemove }: {
  item: ShoppingItem;
  name: string;
  price: string[];
  busy: boolean;
  onBought: () => void;
  onOpen: () => void;
  onStar: () => void;
  onRemove: () => void;
}) {
  const link = item.link && productLink(item.link);
  // Automatic notes only say where the request came from.
  const note = /^از (?:موجودی|تمام‌شده)/u.test(item.note) ? '' : item.note;
  const details = combineItemDetails(item.details, note);

  return (
    <li className="workbench-row">
      <Picture name={item.label || item.text} section={item.group} />
      <div className="workbench-item">
        <strong><bdi>{name}</bdi></strong>
        {(details || price.length > 0 || link) && (
          <div className="workbench-item-meta">
            {details && <span><bdi>{details}</bdi></span>}
            {price.map(part => <span key={part}><bdi>{part}</bdi></span>)}
            {link && <a className="workbench-product-link" href={link} target="_blank" rel="noreferrer"><Link2 size={14} aria-hidden="true" /> {t('لینک', 'Link')}</a>}
          </div>
        )}
      </div>
      <div className="workbench-row-actions">
        <button type="button" className="workbench-icon-button workbench-icon-button--star" aria-label={`${t('ضروری', 'Essential')} · ${name}`} title={t('ضروری', 'Essential')} aria-pressed={item.starred} disabled={busy} onClick={onStar}>
          <Star size={17} aria-hidden="true" />
        </button>
        <button type="button" className="workbench-icon-button" aria-label={t(`قیمت و فروشگاه ${name}`, `Price and store for ${name}`)} title={t('قیمت و فروشگاه', 'Price and store')} disabled={busy} onClick={onOpen}>
          <Tag size={17} aria-hidden="true" />
        </button>
        <button type="button" className="workbench-icon-button workbench-icon-button--danger" aria-label={t(`حذف ${name} از لیست`, `Remove ${name} from the list`)} title={t('حذف از لیست', 'Remove from list')} disabled={busy} onClick={onRemove}>
          <Trash2 size={17} aria-hidden="true" />
        </button>
        <button type="button" className="workbench-icon-button" disabled={busy} onClick={onBought}
          aria-label={t(`${name} خریده شد`, `Bought ${name}`)} title={t('خریده شد؛ افزودن به موجودی', 'Bought, move to pantry')}>
          <Check size={17} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

/** Past prices, the shops we prefer, and an optional purchase record for one item. */
function PriceDialog({ item, name, options, stores, today, busy, close, update }: {
  item: ShoppingItem;
  name: string;
  options: ReturnType<typeof itemStores>;
  stores: string[];
  today: string;
  busy: boolean;
  close: () => void;
  update: Mutate;
}) {
  const [store, setStore] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const { product, chosen, best } = options;
  const unit = product?.unit === 'kg' ? t('هر کیلو', 'per kg') : t('هر لیتر', 'per litre');
  const plain = readableName(item.label || item.text);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    let amountCents: number | undefined;
    try {
      amountCents = price.trim() ? parseChf(price) : undefined;
    } catch (cause) {
      setError(cause instanceof Error ? message(cause.message) : t('مبلغ معتبر نیست.', 'Enter a valid amount.'));
      return;
    }
    setError('');
    // Each request has a permanent ID, so a retry records the same purchase.
    const saved = await update({
      op: 'purchase.import',
      purchase: {
        receiptId: `kitchen-shopping-v2:${item.id}`, date: today, store: store.trim() || 'نامشخص',
        items: [{
          name: plain, details: item.details || undefined, section: item.group ?? undefined,
          quantity: String(data.get('amount') ?? '').trim() || undefined,
          useBy: String(data.get('expires') ?? '').trim() || undefined, amountCents,
        }],
      },
    }, { text: t(`${name} به موجودی اضافه شد.`, `${name} moved to your pantry.`) });
    if (saved) close();
    else setError(t('ثبت نشد. دوباره امتحان کنید.', 'Could not save the purchase. Try again.'));
  }

  return (
    <WorkbenchDialog title={name} close={close} busy={busy}>
      {product && product.stores.length > 0 && (
        <ul className="shopping-prices" aria-label={t('قیمت‌های پرداخت‌شده', 'Prices we paid')}>
          {product.stores.map(shop => (
            <li key={shop.store}>
              <button type="button" disabled={busy} onClick={() => { setStore(storeLabel(shop.store)); setPrice(chfInput(shop.cents)); }}
                title={t('درج در فرم', 'Use this in the form')}>
                <strong><bdi>{storeLabel(shop.store)}</bdi>{best.includes(shop.store) && <span className="workbench-pill workbench-pill--sage">{t('ارزان‌تر', 'Cheaper')}</span>}</strong>
                <span><bdi>{formatChf(shop.cents)}</bdi>{shop.unitCents !== null && <> · {unit} <bdi>{formatChf(shop.unitCents)}</bdi></>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="shopping-stores" disabled={busy}>
        <legend>{t('فروشگاه همیشگی', 'Usual shop')}</legend>
        {[...new Set([...chosen, ...(product?.stores.map(shop => shop.store) ?? []), ...stores])].map(shop => (
          <button type="button" key={shop} aria-pressed={chosen.includes(shop)}
            onClick={() => void update({
              op: 'shop.stores', text: plain,
              stores: chosen.includes(shop) ? chosen.filter(value => value !== shop) : [...chosen, shop],
            })}>{storeLabel(shop)}</button>
        ))}
      </fieldset>
      <form onSubmit={event => void save(event)}>
        <h3 className="shopping-record">{t('خرید این بار', 'This purchase')} <small>{t('اختیاری', 'optional')}</small></h3>
        <div className="workbench-form-fields shopping-price-form">
          <label><span>{t('فروشگاه', 'Store')}</span><input value={store} onChange={event => setStore(event.target.value)} maxLength={100} dir="auto" readOnly={busy} /></label>
          <label><span>{t('قیمت به فرانک', 'Price in CHF')}</span><input value={price} onChange={event => setPrice(event.target.value)} inputMode="decimal" placeholder="4.80" dir="ltr" readOnly={busy} /></label>
          <label><span>{t('مقدار', 'Quantity')}</span><input name="amount" maxLength={200} placeholder={t('مثلاً ۲ بسته', 'e.g. 2 packs')} dir="auto" readOnly={busy} /></label>
          <label><span>{t('تاریخ مصرف', 'Use by')}</span><input name="expires" type="date" min="1700-01-01" max="2199-12-31" dir="ltr" readOnly={busy} /></label>
        </div>
        {error && <p className="workbench-dialog-error" role="alert">{error}</p>}
        <div className="workbench-dialog-actions">
          <button type="submit" className="workbench-button workbench-button--primary" disabled={busy}><Check size={17} aria-hidden="true" />{t('خریده شد', 'Bought')}</button>
        </div>
      </form>
    </WorkbenchDialog>
  );
}

export function Shopping({ state, mutate, addToList, openPurchaseImport }: ShoppingProps) {
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'all' | 'essential' | 'stores'>('all');
  const [prices, setPrices] = useState<ProductPrice[]>([]);
  // Shops left out of this trip.
  const [skipped, setSkipped] = useState<string[]>([]);
  const [priced, setPriced] = useState<number | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [order, setOrder] = useSortOrder();
  const activeRequest = useRef(false);

  const purchases = state.purchased;
  useEffect(() => {
    const controller = new AbortController();
    // The list works without prices, so a failed request stays quiet.
    request<PriceReport>('/api/prices', { signal: controller.signal })
      .then(report => { if (!controller.signal.aborted) setPrices(report.products ?? []); }).catch(() => {});
    return () => controller.abort();
  }, [purchases]);
  const products = useMemo(() => new Map(prices.map(product => [product.key, product])), [prices]);

  const groups = state.shopping.flatMap((section) => [
    ...section.groups,
    { title: t('بدون دسته', 'Uncategorised'), items: section.items },
  ]).filter(({ items }) => items.length > 0);
  const listed = new Set(groups.flatMap(({ items }) => items).map(({ label, text }) => productKey(readableName(label || text))));
  const items = groups.flatMap(group => group.items);
  const essentials = items.filter(({ starred }) => starred);
  const knownStores = [...new Set(items.flatMap(item => itemStores(item, products, state.stores).stores))]
    .sort((a, b) => a.localeCompare(b));
  // Every shop we have used, most frequent first.
  const frequency = new Map<string, number>();
  for (const { stores } of prices) for (const { store } of stores) frequency.set(store, (frequency.get(store) ?? 0) + 1);
  const allStores = [...frequency].sort((a, b) => b[1] - a[1]).map(([store]) => store).slice(0, 5);
  const visible = view === 'essential' && essentials.length ? 'essential' : view === 'stores' && knownStores.length ? 'stores' : 'all';
  const { trip, anywhere } = planTrip(items, products, state.stores, knownStores.filter(store => !skipped.includes(store)));
  const cards = visible === 'stores' ? [
    ...trip.map(({ store, items }) => ({ title: storeLabel(store), items })),
    ...(anywhere.length ? [{ title: t('بدون ترجیح', 'Anywhere'), items: anywhere }] : []),
  ] : groups.map(group => ({ ...group, items: visible === 'essential' ? group.items.filter(({ starred }) => starred) : group.items }))
    .filter(group => group.items.length);
  const estimate = estimateList(visible === 'essential' ? essentials : items, products);
  const pricedItem = items.find(({ id }) => id === priced);
  const firstHome = visible === 'stores' ? -1 : cards.findIndex(({ title }) => !isFoodSection(title));
  const depleted = finishedItems(state).filter(({ name }) => !listed.has(productKey(name))).sort((a, b) => (
    Number(b.essential) - Number(a.essential) ||
    String(b.props['تاریخ'] || '').localeCompare(String(a.props['تاریخ'] || ''))
  ));
  const history = [...state.purchased].reverse().flatMap(({ title, items, groups: purchasedGroups }) => {
    const rows = [...items, ...purchasedGroups.flatMap((group) => group.items)];
    const date = title.match(/\d{4}-\d{2}-\d{2}/)?.[0] || rows[0]?.date;
    return rows.length ? [{ title, date, rows }] : [];
  }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  // Essentials stay at the top of their group in either order.
  const arrange = (list: ShoppingItem[]) => sortItems(list, order, {
    locale, name: item => productLabel(readableName(item.label || item.text)), age: item => ({ date: item.requestedOn ?? '', id: item.id }),
  }).sort((a, b) => Number(b.starred) - Number(a.starred));

  async function remove(item: ShoppingItem) {
    const plain = readableName(item.label || item.text);
    const name = productLabel(plain);
    if (await update({ op: 'shop.remove', id: item.id }, {
      text: t(`${name} از لیست حذف شد.`, `${name} removed.`),
      // Undo puts the row back without counting as a new request, which would take it out of the pantry.
      undo: item.origin === 'low' && item.inventoryItemId != null
        ? { op: 'inv.low', id: item.inventoryItemId, all: true, low: true }
        : { op: 'shop.add', text: plain, group: item.group ?? undefined, details: item.details, note: item.note, keepStock: true },
    })) setPriced(null);
  }

  const update: Mutate = async (...args) => {
    if (activeRequest.current) return false;
    activeRequest.current = true;
    setBusy(true);
    try {
      return await mutate(...args);
    } finally {
      activeRequest.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="workbench" aria-labelledby="shopping-heading">
      <header className="workbench-heading">
        <h1 id="shopping-heading">{t('لیست خرید', 'Shopping list')}</h1>
        <button type="button" className="workbench-button workbench-button--quiet" onClick={openPurchaseImport}>
          <ReceiptText size={19} aria-hidden="true" /> {t('ثبت خرید', 'Record purchases')}
        </button>
      </header>
      <ShoppingAdd addToList={addToList} categories={state.shopGroups} />

      <div className="workbench-shopping-grid">
        <div className="workbench-shopping-main">
          {items.length > 0 && (
            <div className="workbench-toolbar">
              {(essentials.length > 0 || knownStores.length > 0) && (
                <div className="workbench-tabs" role="group" aria-label={t('نمایش', 'Show')}>
                  <button type="button" aria-pressed={visible === 'all'} onClick={() => setView('all')}>{t('همه', 'All')}<span>{numerals.format(items.length)}</span></button>
                  {essentials.length > 0 && <button type="button" aria-pressed={visible === 'essential'} onClick={() => setView('essential')}>{t('ضروری‌ها', 'Essentials')}<span>{numerals.format(essentials.length)}</span></button>}
                  {knownStores.length > 0 && <button type="button" aria-pressed={visible === 'stores'} onClick={() => setView('stores')}>{t('بر اساس فروشگاه', 'By shop')}</button>}
                </div>
              )}
              <SortSelect value={order} onChange={setOrder} />
              {estimate.known > 0 && (
                <p className="shopping-estimate">
                  {t('حدود', 'About')} <strong><bdi>{formatChf(estimate.cents)}</bdi></strong>
                  {estimate.known < estimate.count && <> {t(`برای ${numerals.format(estimate.known)} قلم از ${numerals.format(estimate.count)} قلم`, `for ${estimate.known} of ${estimate.count} items`)}</>}
                </p>
              )}
            </div>
          )}
          {visible === 'stores' && knownStores.length > 1 && (
            <div className="shopping-stores" role="group" aria-label={t('فروشگاه‌های مورد استفاده', 'Which shops are we visiting?')}>
              {knownStores.map(store => (
                <button type="button" key={store} aria-pressed={!skipped.includes(store)}
                  onClick={() => setSkipped(skipped.includes(store) ? skipped.filter(value => value !== store) : [...skipped, store])}>{storeLabel(store)}</button>
              ))}
            </div>
          )}
          {cards.length > 0 ? (
            <section className="workbench-card" aria-label={t('برای خرید', 'To buy')}>
              {cards.map(({ title, items }, index) => (
                <div className={index === firstHome && index > 0 ? 'shopping-group shopping-group--home' : 'shopping-group'} key={title}>
                  <div className="shopping-group-head">
                    <h2>{label(title)}</h2>
                    {visible === 'all' && state.shopGroups.includes(title) && (
                      <button type="button" className="workbench-icon-button category-add" onClick={() => setAddingTo(title)}
                        aria-label={t(`افزودن به ${title}`, `Add to ${label(title)}`)} title={t(`افزودن به ${title}`, `Add to ${label(title)}`)}>
                        <Plus size={17} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <ul className="workbench-list">
                    {arrange(items).map((item) => {
                      const plain = readableName(item.label || item.text);
                      const name = productLabel(plain);
                      return (
                        <ShoppingRow key={item.id} item={item} name={name} busy={busy} onOpen={() => setPriced(item.id)}
                          price={priceText(itemStores(item, products, state.stores))} onRemove={() => void remove(item)}
                          onBought={() => void update({ op: 'shop.purchase', id: item.id, pantry: {} }, {
                            text: t(`${name} به موجودی اضافه شد.`, `${name} moved to your pantry.`),
                          })}
                          onStar={() => void update({ op: 'shop.star', id: item.id, starred: !item.starred }, {
                            text: item.starred ? t(`${name} دیگر ضروری نیست.`, `${name} is no longer essential.`) : t(`${name} ضروری شد.`, `${name} marked essential.`),
                          })} />
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          ) : (
            <div className="workbench-card workbench-empty">
              <ShoppingBasket size={24} aria-hidden="true" />
              <h2>{t('چیزی برای خرید نیست', 'Nothing to buy')}</h2>
            </div>
          )}
        </div>
        <aside className="workbench-shopping-aside" aria-label={t('تمام‌شده‌ها و خریدهای قبلی', 'Finished items and past purchases')}>
          {depleted.length > 0 && (
            <section className="workbench-card">
              <div className="workbench-card-head">
                <h2>{t('تمام‌شده‌ها؛ خرید دوباره؟', 'Finished, buy again?')}</h2>
              </div>
              <DepletedList items={depleted.slice(0, 5)} onAdd={(name, section) => void addToList(name, section || undefined)} activeItems={listed} />
              {depleted.length > 5 && (
                <details className="workbench-details">
                  <summary><ChevronDown size={16} aria-hidden="true" /> {t(`${numerals.format(depleted.length - 5)} قلم دیگر`, `${depleted.length - 5} more`)}</summary>
                  <DepletedList items={depleted.slice(5)} onAdd={(name, section) => void addToList(name, section || undefined)} activeItems={listed} />
                </details>
              )}
            </section>
          )}
          {history.length > 0 && (
            <section className="workbench-card">
              <div className="workbench-card-head">
                <h2>{t('خریدهای قبلی', 'Past purchases')}</h2>
              </div>
              {history.map(({ title, date, rows }, index) => (
                <details className="workbench-details workbench-history-day" key={`${title}-${index}`}>
                  <summary>
                    <ChevronDown size={16} aria-hidden="true" /> {date ? <time dateTime={date}>{date}</time> : label(title)}
                    <span className="workbench-count">{itemCount(rows.length)}</span>
                  </summary>
                  <ul className="workbench-history-items">
                    {rows.map((item, rowIndex) => (
                      <li key={`${item.name}-${rowIndex}`}>
                        <div className="workbench-item">
                          <strong><bdi>{productLabel(item.name)}</bdi></strong>
                          {item.details && <div className="workbench-item-meta"><bdi>{item.details}</bdi></div>}
                        </div>
                        {item.priceCents != null && <bdi className="workbench-product-facts">{formatChf(item.priceCents)}</bdi>}
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </section>
          )}
        </aside>
      </div>
      {addingTo && (
        <WorkbenchDialog title={t(`افزودن به ${addingTo}`, `Add to ${label(addingTo)}`)} close={() => setAddingTo(null)} busy={false}>
          <ShoppingAdd addToList={addToList} categories={state.shopGroups} group={addingTo} />
        </WorkbenchDialog>
      )}
      {pricedItem && (
        <PriceDialog key={pricedItem.id} item={pricedItem} name={productLabel(readableName(pricedItem.label || pricedItem.text))}
          options={itemStores(pricedItem, products, state.stores)} stores={allStores} today={state.today}
          busy={busy} close={() => setPriced(null)} update={update} />
      )}
    </section>
  );
}
