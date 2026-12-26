#!/usr/bin/env node
// Compact CLI over SQLite. Every command prints one short line, so an agent
// can operate the kitchen without reading whole tables or markdown files.
import { parseArgs } from 'node:util';
import * as store from '../lib/store.mjs';
import { todayISO } from '../lib/date.mjs';

const [, , cmd, sub, ...rest] = process.argv;
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    group: { type: 'string' },
    section: { type: 'string' },
    qty: { type: 'string' },
    exp: { type: 'string' },
    buy: { type: 'string' },
    name: { type: 'string' },
    prop: { type: 'string' },
    value: { type: 'string' },
    store: { type: 'string' },
    cat: { type: 'string' },
    item: { type: 'string' },
    amount: { type: 'string' },
    date: { type: 'string' },
    note: { type: 'string' },
    link: { type: 'string' },
    why: { type: 'string' },
    json: { type: 'boolean' },
  },
});

const text = positionals.join(' ').trim();

function out(s) { process.stdout.write(s + '\n'); }
function fail(e) { process.stderr.write('خطا: ' + (e.message || e) + '\n'); process.exit(1); }

function propsFrom(values) {
  const props = {};
  if (values.qty) props['مقدار'] = values.qty;
  if (values.exp) props['مصرف'] = values.exp;
  if (values.buy) props['خرید'] = values.buy;
  return props;
}

try {
  if (!cmd || cmd === 'help') {
    out(`دستورها:
  kitchen summary                     خلاصهٔ یک‌خطی وضعیت
  kitchen shop                        لیست خرید
  kitchen shop add "متن" [--group "میوه و سبزیجات"] [--note "یادداشت"] [--link "https://..."]
  kitchen shop done "متن"             تیک زدن
  kitchen shop purchase "متن"          خرید شد + انتقال به پایین
  kitchen shop move "متن" --group "خشکبار و غلات"
  kitchen shop star "متن"             ستارهٔ ضروری
  kitchen shop unstar "متن"           برداشتن ستاره
  kitchen shop rm "متن"
  kitchen shop note "متن" --note "..." --link "https://..."
  kitchen inv                         موجودی
  kitchen inv add "نام" [--section "لبنیات"] [--qty "۱ عدد"] [--exp 2026-11-01]
  kitchen inv low "نام"               در حال اتمام + افزودن به خرید
  kitchen inv ok "نام"                برداشتن از کم‌موجودی
  kitchen inv rm "نام"
  kitchen inv set "نام" --prop مصرف --value 2026-11-01
  kitchen depleted                    تمام‌شده‌های منتظر خرید
  kitchen depleted add "نام" --qty "۱ عدد" --why "تمام شد"
  kitchen depleted bought "نام"
  kitchen depleted rm "نام"
  kitchen exp                         جدول خرج‌ها + جمع
  kitchen expense add --store لیدل --cat خوراک --item "نان" --amount 2.50
  kitchen log add "غذا"
  kitchen recipe list
  kitchen recipe show "املت"
  kitchen state --json                وضعیت کامل برای اپ`);
    process.exit(0);
  }

  if (cmd === 'summary') {
    out(store.summaryText());
  } else if (cmd === 'state') {
    out(JSON.stringify({
      today: todayISO(),
      shopping: store.shoppingView(),
      depleted: store.depletedView(),
      inventory: store.inventoryView(),
      expenses: store.expensesView(),
      log: store.logView(),
      recipes: store.recipesList(),
    }, null, values.json ? 2 : 0));
  } else if (cmd === 'shop') {
    if (!sub || sub === 'list') {
      const items = store.shoppingView().flatMap((s) => [...s.items, ...s.groups.flatMap((g) => g.items)]);
      out(items.filter((i) => !i.done).map((i) => {
        const bits = [`• ${i.label || i.text}`];
        if (i.group) bits.push(`[${i.group}]`);
        if (i.starred) bits.push('★ ضروری');
        if (i.low) bits.push('! در حال اتمام');
        if (i.note) bits.push(`یادداشت: ${i.note}`);
        if (i.link) bits.push(i.link);
        return bits.join(' | ');
      }).join('\n') || 'خالی');
    } else if (sub === 'add') {
      const group = values.group || store.inferShoppingGroup(text);
      if (!group) fail(new Error('دستهٔ این قلم معلوم نشد؛ با --group بده'));
      store.shoppingAdd(text, { group, section: values.section || 'لیست خرید', note: values.note || '', link: values.link || '', teach: values.group != null });
      out(`اضافه شد: ${text} → ${group}`);
    } else if (sub === 'move') {
      if (!values.group) fail(new Error('--group لازم است'));
      const group = store.shoppingMove(text, values.group);
      out(`منتقل شد: ${text} → ${group}`);
    } else if (sub === 'star' || sub === 'unstar') {
      store.shoppingStar(text, sub === 'star');
      out((sub === 'star' ? 'ستاره گرفت: ' : 'ستاره برداشته شد: ') + text);
    } else if (sub === 'note') {
      store.shoppingNote(text, { note: values.note || '', link: values.link || '' });
      out('یادداشت ذخیره شد: ' + text);
    } else if (sub === 'done') {
      const nowDone = store.shoppingToggle(text);
      out((nowDone ? 'تیک خورد: ' : 'تیک برداشته شد: ') + text);
    } else if (sub === 'purchase') {
      store.shoppingPurchase(text, values.group || null);
      out('خرید شد: ' + text);
    } else if (sub === 'rm') {
      store.shoppingRemove(text);
      out('حذف شد: ' + text);
    } else fail(new Error('زیردستور نامعتبر'));
  } else if (cmd === 'inv') {
    if (!sub || sub === 'list') {
      for (const s of store.inventoryView()) {
        out(`## ${s.title}`);
        for (const it of s.items) {
          const p = Object.entries(it.props).map(([k, v]) => `${k}: ${v}`).join(' | ');
          out(`- ${it.name}${p ? '  [' + p + ']' : ''}`);
        }
      }
    } else if (sub === 'add') {
      const section = values.section || store.inferInventorySection(text);
      if (!section) fail(new Error('دستهٔ این قلم معلوم نشد؛ با --section بده'));
      store.inventoryAdd(text, { section, props: propsFrom(values), teach: values.section != null });
      out(`اضافه شد: ${text} → ${section}`);
    } else if (sub === 'low' || sub === 'ok') {
      store.inventoryLow(text, sub === 'low');
      out((sub === 'low' ? 'در حال اتمام: ' : 'از کم‌موجودی برداشته شد: ') + text);
    } else if (sub === 'rm') {
      store.inventoryRemove(text);
      out('حذف شد و در تمام‌شده‌ها ثبت شد: ' + text);
    } else if (sub === 'set') {
      store.inventorySet(values.name || text, values.prop, values.value);
      out('به‌روز شد');
    } else fail(new Error('زیردستور نامعتبر'));
  } else if (cmd === 'depleted' || cmd === 'finished') {
    if (!sub || sub === 'list') {
      const d = store.depletedView();
      if (!d.active.length) out('خالی');
      else {
        for (const it of d.active) {
          const p = Object.entries(it.props).map(([k, v]) => `${k}: ${v}`).join(' | ');
          out(`- ${it.essential ? '★ ' : ''}${it.name}${p ? '  [' + p + ']' : ''}`);
        }
      }
      if (d.bought.length) out(`خریدشده‌های قبلی: ${d.bought.length}`);
    } else if (sub === 'add') {
      store.depletedAdd(text, { qty: values.qty || '', why: values.why || 'تمام شد' });
      out('ثبت شد: ' + text);
    } else if (sub === 'bought') {
      const ok = store.depletedBought(text);
      out(ok ? 'خرید شد: ' + text : 'در لیست نبود: ' + text);
    } else if (sub === 'rm') {
      const ok = store.depletedRemove(text);
      out(ok ? 'حذف شد: ' + text : 'پیدا نشد: ' + text);
    } else fail(new Error('زیردستور نامعتبر'));
  } else if (cmd === 'exp' || cmd === 'expenses') {
    const e = store.expensesView();
    if (!e) out('جدولی نیست');
    else {
      out(`${e.title} — جمع محاسبه‌شده: ${store.money(e.computed.total)} · جمع ذخیره‌شده: ${e.stored?.total != null ? store.money(e.stored.total) : '—'}`);
      out(Object.entries(e.computed.byCategory).map(([k, v]) => `${k}: ${store.money(v)}`).join(' · '));
      out(Object.entries(e.computed.byStore).map(([k, v]) => `${k}: ${store.money(v)}`).join(' · '));
      out(`ردیف‌ها: ${e.rows.length}`);
    }
  } else if (cmd === 'expense') {
    if (sub === 'add') {
      const date = values.date || todayISO();
      store.expenseAdd({
        date,
        store: values.store,
        category: values.cat,
        item: values.item,
        amount: Number(values.amount),
      });
      const all = store.expensesView();
      const title = store.monthTitleFor(date);
      const idx = Math.max(0, all.months.findIndex((m) => m.title === title));
      const e = store.expensesView(idx);
      out(`ثبت شد · ${e.title}: ${store.money(e.computed.total)}`);
    } else if (sub === 'recompute') {
      store.recomputeTotals();
      out('جمع‌ها بازمحاسبه شد');
    } else fail(new Error('زیردستور نامعتبر'));
  } else if (cmd === 'log') {
    if (!sub || sub === 'list') out(store.logView().map((l) => `${l.date} — ${l.text}`).join('\n'));
    else if (sub === 'add') { store.logAdd(text, values.date || todayISO()); out('ثبت شد'); }
    else fail(new Error('زیردستور نامعتبر'));
  } else if (cmd === 'recipe') {
    if (!sub || sub === 'list') out(store.recipesList().map((r) => '• ' + r.name + (r.time ? ` (${r.time} دقیقه)` : '')).join('\n'));
    else if (sub === 'show') out(store.recipeText(text));
    else fail(new Error('زیردستور نامعتبر'));
  } else {
    fail(new Error('دستور ناشناخته: ' + cmd));
  }
} catch (e) {
  fail(e);
}
