import { toFaDigits } from '../../lib/date.mjs';
import { exactProductName, productKey } from '../catalogue/items.mjs';
import { englishNames } from '../catalogue/names.mjs';
import { finishedItems, recentlyStocked } from '../catalogue/stock-activity.mjs';
import { estimateList } from '../expenses/shopping-trip.mjs';
import { getExpenses, getPrices } from '../expenses/worker.mjs';
import { priceSearchKey } from '../expenses/prices.mjs';
import { getKitchenState } from './kitchen.mjs';

const money = new Intl.NumberFormat('en-CH', { style: 'currency', currency: 'CHF' });
const francs = new Intl.NumberFormat('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const month = /^(?:17|18|19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/u;
const single = text => ({ text, hasNext: false });

function compact(text, limit) {
  const line = text.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').replace(/\s+/gu, ' ').trim();
  return line.length <= limit ? line : line.slice(0, limit - 1).replace(/[\ud800-\udbff]$/u, '') + '…';
}

function product(value, fa) {
  const name = exactProductName(value);
  return name ? (fa ? name : englishNames.get(name) ?? value) : value;
}

export async function kitchenPage(db, command, query = '', fa = false, page = 0) {
  const tr = (persian, english) => fa ? persian : english;
  const number = count => fa ? toFaDigits(count) : String(count);
  const chf = cents => fa ? francs.format(cents / 100) + ' فرانک' : money.format(cents / 100);
  query = query.trim();

  function list(title, entries, render, size = 20, summary = '') {
    if (!entries.length) {
      const empty = command === 'price' ? tr('قیمتی ثبت نشده است.', 'No recorded prices.')
        : tr('موردی پیدا نشد.', 'No matching items.');
      return single(title + '\n' + empty);
    }
    const pages = Math.ceil(entries.length / size);
    const index = Number.isSafeInteger(page) ? Math.min(Math.max(page, 0), pages - 1) : 0;
    const start = index * size;
    const lines = [title + ' · ' + number(entries.length)];
    if (summary) lines.push(summary);
    if (pages > 1) lines.push(tr(`صفحهٔ ${number(index + 1)} از ${number(pages)}`, `Page ${index + 1} of ${pages}`));
    lines.push('', ...entries.slice(start, start + size).map(item => '• ' + render(item)));
    if (command === 'stock' && pages > 1) {
      lines.push('', tr('برای جست‌وجو بنویسید «موجودی شیر».', 'Try “stock milk” to search.'));
    }
    return { text: lines.join('\n'), hasNext: index + 1 < pages };
  }

  if (command === 'spending') {
    const period = query.replace(/[۰-۹٠-٩]/gu, digit => String(digit.charCodeAt(0) & 15));
    if (period && !month.test(period)) {
      return single(tr('ماه میلادی را مثل «هزینه ۲۰۲۶-۰۱» بنویسید.', 'Enter a month, e.g. “spending 2026-01”.'));
    }
    const ledger = await getExpenses(db, period || null);
    const total = ledger.transactions.reduce((sum, item) => sum + item.amountCents, 0);
    const count = ledger.transactions.length;
    const lines = [
      tr('هزینه‌ها', 'Spending') + ' · ' + number(ledger.month), '',
      chf(total) + ' · ' + number(count) + ' ' + tr('تراکنش', count === 1 ? 'transaction' : 'transactions'),
    ];
    if (ledger.budgetCents !== null) {
      const remaining = ledger.budgetCents - total;
      const caption = remaining >= 0 ? tr('باقی‌مانده', 'Remaining') : tr('بیش از بودجه', 'Over budget');
      lines.push(tr('بودجه', 'Budget') + ' · ' + chf(ledger.budgetCents), caption + ' · ' + chf(Math.abs(remaining)));
    }
    return single(lines.join('\n'));
  }

  if (command === 'price') {
    if (!query || query.length > 120) return single(tr('نام کالا را مثل «قیمت شیر» بنویسید.', 'Try “price milk” to find a product.'));
    const { items } = await getPrices(db, query);
    return list(tr('میانهٔ قیمت‌های پرداختی', 'Recorded prices · Median paid'), items, item => {
      const unit = { kg: tr('هر کیلوگرم', 'per kg'), l: tr('هر لیتر', 'per litre'), line: tr('هر ردیف فیش', 'per receipt line') }[item.unit];
      const name = item.label.split(' · ').map(part => product(part, fa)).join(' · ');
      const lines = item.stores.map(store => {
        const count = number(store.samples) + ' ' + tr('خرید', store.samples === 1 ? 'purchase' : 'purchases');
        return '  ' + [compact(store.store, 42), chf(store.medianCents) + ' ' + unit, count, store.lastDate].join(' · ');
      });
      return [compact(name, 96), ...lines].join('\n');
    }, 3);
  }

  if (!['stock', 'low', 'finished', 'shopping', 'recent'].includes(command)) return null;
  const state = await getKitchenState(db);
  const items = state.inventory.flatMap(section => section.items);
  const row = item => compact([product(item.name, fa), item.props.مقدار, item.props.جزئیات].filter(Boolean).join(' · '), 150);
  switch (command) {
    case 'stock': {
      const search = priceSearchKey(query);
      const name = productKey(query);
      const shown = items.filter(item => !search || productKey(item.name) === name ||
        priceSearchKey([item.name, product(item.name, true), product(item.name, false), item.details].join(' ')).includes(search));
      return list(tr('موجودی', 'Pantry stock'), shown, row);
    }
    case 'low': return list(tr('در حال اتمام', 'Running low'), items.filter(item => item.low), row);
    case 'finished': return list(tr('تمام‌شده‌ها', 'Finished items'), finishedItems(state), row);
    case 'shopping': {
      const shopping = state.shopping.flatMap(section => [section.items, ...section.groups.map(group => group.items)]).flat()
        .filter(item => !item.done).sort((a, b) => Number(Boolean(b.starred)) - Number(Boolean(a.starred)));
      const { products } = await getPrices(db, '');
      const { count, known, cents } = estimateList(shopping, new Map(products.map(product => [product.key, product])));
      const partial = known < count ? tr(` برای ${number(known)} تا از ${number(count)} قلم`, ` for ${known} of ${count} items`) : '';
      const summary = known ? tr('حدود ', 'About ') + chf(cents) + partial : undefined;
      return list(tr('🛒 لیست خرید', '🛒 Shopping list'), shopping, item =>
        compact((item.starred ? '★ ' : '') + [product(item.label, fa), item.details].filter(Boolean).join(' · '), 150), 20, summary);
    }
    case 'recent': return list(tr('تازه اضافه‌شده‌ها · ۳۰ روز اخیر', 'Recently stocked · Last 30 days'),
      recentlyStocked(state.inventory, state.today), ({ item, date }) => row(item) + ' · ' + date);
  }
}

export async function kitchenReply(db, command, query = '', fa = false, page = 0) {
  return (await kitchenPage(db, command, query, fa, page))?.text ?? null;
}
