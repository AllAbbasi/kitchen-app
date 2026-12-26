// Kitchen app front end — vanilla, no deps, no build step.
// One render path per tab over /api/state; mutations go through /api/op.
// Persian-first, phone-first UI: bottom nav, FAB quick sheet, toast rail,
// bottom-sheet dialogs.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripWiki = (s) => String(s ?? '')
  .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
  .replace(/\[\[([^\]]+)\]\]/g, '$1');
const faToEn = (s) => String(s).replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c));
const faInt = (n) => String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
const num = (n) => Number(n).toLocaleString('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** ISO dates must not participate in RTL bidi reordering; isolate them. */
const datel = (s) => `<span dir="ltr">${esc(s)}</span>`;

const TOOL_FA = {
  shell: 'ترمینال', read: 'خواندن', write: 'نوشتن', edit: 'ویرایش', grep: 'جست‌وجو',
  glob: 'جست‌وجوی فایل', skill: 'مهارت', webfetch: 'وب', websearch: 'وب', task: 'زیرکار',
};

// Server-side SHOP_GROUPS in lib/categorize.mjs; mirrored here for the ask-once dialog.
const SHOP_CATEGORIES = [
  'میوه و سبزیجات',
  'لبنیات و تخم‌مرغ',
  'گوشت و پروتئین',
  'خشکبار و غلات',
  'کنسرو، سس و روغن',
  'خانه و نظافت',
  'ابزار آشپزخانه',
  'شخصی',
];

const SHOP_ICONS = {
  'میوه و سبزیجات': '🥬',
  'لبنیات و تخم‌مرغ': '🥛',
  'گوشت و پروتئین': '🍗',
  'خشکبار و غلات': '🌾',
  'کنسرو، سس و روغن': '🫙',
  'خانه و نظافت': '🧽',
  'ابزار آشپزخانه': '🍳',
  'شخصی': '👕',
};

// ------------------------------------------------------------------ state refs

let state = null;
let activeTab = 'dash';
let shopRefs = [];
let depRefs = [];
let depTopRefs = [];
let invRefs = [];
let currentRecipe = '';
let currentRecipeData = null;

// ------------------------------------------------------------------ api

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok || data.error) throw new Error(data.error || ('خطای سرور ' + res.status));
  return data;
}

async function op(payload) {
  const res = await api('/api/op', payload);
  await loadState();
  return res.result;
}

// ------------------------------------------------------------------ toast rail

function toast(msg, opts = {}) {
  const rail = $('#toastRail');
  if (!rail) return;
  const item = document.createElement('div');
  item.className = 'toast-item' + (opts.bad ? ' bad' : '');
  const text = document.createElement('span');
  text.style.minWidth = '0';
  text.textContent = msg;
  item.appendChild(text);
  let timer = null;
  const dismiss = () => { clearTimeout(timer); item.remove(); };
  if (opts.action) {
    const act = document.createElement('button');
    act.type = 'button';
    act.textContent = opts.action.label;
    act.onclick = async () => {
      dismiss();
      try { await opts.action.run(); } catch (e) { toast(e.message, { bad: true }); }
    };
    item.appendChild(act);
  }
  rail.appendChild(item);
  timer = setTimeout(dismiss, opts.action ? 7000 : 2800);
}

// ------------------------------------------------------------------ dialog sheet

function fieldHtml(f) {
  if (f.type === 'select') {
    return `<label>${esc(f.label)}</label><select data-field="${esc(f.name)}">${f.options.map((o) => `<option ${o === f.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  }
  return `<label>${esc(f.label)}</label><input type="${f.type || 'text'}" data-field="${esc(f.name)}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}">`;
}

function dialog({ title, fields = [], okLabel = 'ثبت', extra = '', hint = '' }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'overlay';
    wrap.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">
      <h3>${esc(title)}</h3>
      ${hint ? `<p class="hero-sub" style="margin:-4px 0 8px">${esc(hint)}</p>` : ''}
      <form>
        ${fields.map(fieldHtml).join('')}
        <div class="actions">
          ${extra}
          <button type="button" class="btn ghost" data-cancel>انصراف</button>
          <button type="submit" class="btn">${esc(okLabel)}</button>
        </div>
      </form>
    </div>`;
    document.body.appendChild(wrap);
    const close = (val) => { wrap.remove(); resolve(val); };
    wrap.querySelector('[data-cancel]').onclick = () => close(null);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(null); });
    const skip = wrap.querySelector('[data-skip]');
    if (skip) skip.onclick = () => close({ skip: true });
    wrap.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const data = {};
      wrap.querySelectorAll('[data-field]').forEach((el) => { data[el.dataset.field] = el.value.trim(); });
      close(data);
    };
    wrap.querySelector('input, select')?.focus();
  });
}

// ------------------------------------------------------------------ theme

function applyTheme(mode) {
  document.documentElement.dataset.theme = mode;
  localStorage.setItem('kitchen-theme', mode);
  $('#themeBtn').title = mode === 'dark' ? 'روشن' : mode === 'light' ? 'خودکار' : 'تاریک';
}

function cycleTheme() {
  const cur = localStorage.getItem('kitchen-theme') || 'auto';
  const next = cur === 'auto' ? 'light' : cur === 'light' ? 'dark' : 'auto';
  applyTheme(next);
  toast(next === 'auto' ? 'رنگ خودکار' : next === 'light' ? 'روشن' : 'تاریک');
}

$('#themeBtn').addEventListener('click', cycleTheme);
applyTheme(localStorage.getItem('kitchen-theme') || 'auto');

// ------------------------------------------------------------------ tabs

function setTab(tab) {
  activeTab = tab;
  $$('.tab').forEach((el) => el.classList.toggle('active', el.dataset.tab === tab));
  $$('nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'chat') { chatFirstRender = true; chatLoad(); schedulePoll(500); }
  else { clearTimeout(chatPollTimer); }
  $('#fab').style.display = (tab === 'chat' || tab === 'recipes') ? 'none' : 'grid';
  window.scrollTo({ top: 0 });
}

$$('nav button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

// ------------------------------------------------------------------ state load

async function loadState() {
  try {
    state = await api('/api/state');
    document.body.classList.toggle('basic', !!state.basic);
    if (state.basic) {
      if (activeTab === 'chat') setTab('dash');
      $('#askBtn').style.display = 'none';
    } else {
      $('#askBtn').style.display = '';
    }
    renderDash();
    renderShopping();
    renderInventory();
    renderExpenses();
    renderRecipes();
    const dot = $('#connDot');
    dot.classList.remove('off');
    dot.title = 'متصل · ' + state.today;
    if (state.model) $('#chatModel').textContent = state.model.name;
  } catch (e) {
    const dot = $('#connDot');
    dot.classList.add('off');
    dot.title = 'قطع — ' + String(e.message || '').slice(0, 80);
    toast('دریافت وضعیت نشد', { bad: true });
  }
}

// ------------------------------------------------------------------ shared bits

function bars(container, obj) {
  const entries = Object.entries(obj).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map((e) => e[1]));
  container.innerHTML = entries.map(([k, v]) => `
    <div class="bar-row">
      <span>${esc(k)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${Math.max(4, (v / max) * 100)}%"></span></span>
      <span class="v">${num(v)}</span>
    </div>`).join('');
}

// ------------------------------------------------------------------ dashboard

function renderDash() {
  const k = state.kitchen;
  $('#todayDate').innerHTML = `${esc(state.weekday)} · ${datel(state.today)}`;

  if (k.today && k.today.lines.length) {
    $('#planTitle').textContent = stripWiki(k.today.lines[0]);
    $('#planSub').textContent = stripWiki(k.today.lines.slice(1).join(' '));
  } else {
    $('#planTitle').textContent = 'برنامه‌ای ثبت نشده';
    $('#planSub').textContent = '';
  }

  const exp = state.expiring || [];
  $('#expiringCount').textContent = exp.length ? `${exp.length} قلم` : 'خالی';
  $('#expiringList').innerHTML = exp.length ? exp.map((e) => {
    const cls = e.days <= 1 ? 'now' : e.days <= 3 ? 'soon' : 'ok';
    const label = e.days < 0 ? `${Math.abs(e.days)} روز گذشته` : e.days === 0 ? 'امروز' : `${e.days} روز`;
    return `<li><div style="flex:1;min-width:0">
      <div class="row between"><span class="item-text">${esc(e.name)}</span><span class="badge ${cls}">${esc(label)}</span></div>
      <div class="hero-sub">${esc(e.section)}${e.due ? ' · ' + datel(e.due) : ''}</div>
    </div></li>`;
  }).join('') : '<li class="empty">چیزی در آستانهٔ مصرف نیست.</li>';

  const pending = allShopItems();
  pending.sort((a, b) => (b.starred ? 1 : 0) - (a.starred ? 1 : 0) || (b.low ? 1 : 0) - (a.low ? 1 : 0));
  const peek = pending.slice(0, 8);
  $('#shopPeek').innerHTML = pending.length
    ? `<div class="peek-chips">${peek.map((i) => `<span class="peek-chip${i.starred ? ' star' : ''}${i.low ? ' low' : ''}">${i.starred ? '★ ' : ''}${i.low ? '! ' : ''}${esc(i.label)}</span>`).join('')}${pending.length > peek.length ? `<span class="peek-more">+${pending.length - peek.length}</span>` : ''}</div>`
    : '<div class="empty">لیست خالی است.</div>';

  const ex = state.expenses;
  if (ex) {
    const gross = ex.stored && ex.stored.total != null ? ex.stored.total : ex.computed.total;
    $('#moneyTotal').textContent = num(gross - (ex.refundsTotal || 0)) + ' فرانک';
    $('#moneySub').textContent = ex.refundsTotal
      ? `خالص · جمع خام ${num(gross)} · برگشتی ${num(ex.refundsTotal)}`
      : 'خرج خالص ماه';
    bars($('#expBars'), ex.computed.byCategory);
    $('#moneyCats').innerHTML = Object.entries(ex.computed.byCategory).map(([c, v]) => `<span>${esc(c)} ${num(v)}</span>`).join('');
    const stored = ex.stored && ex.stored.total;
    const mismatch = stored != null && Math.abs(stored - ex.computed.total) > 0.005;
    const box = $('#moneyMismatch');
    box.style.display = mismatch ? 'block' : 'none';
    if (mismatch) box.textContent = `جمع ذخیره‌شده ${num(stored)} است ولی ردیف‌ها ${num(ex.computed.total)} می‌شوند.`;
  }

  $('#weekList').innerHTML = (k.week || []).map((w) => {
    const parts = w.text.split(':');
    const day = parts.length > 1 ? parts[0] : '';
    const rest = parts.length > 1 ? parts.slice(1).join(':').trim() : w.text;
    return `<div class="week-row">
      <span class="day">${w.done ? '✓ ' : ''}${esc(day)}</span>
      <span class="item-text ${w.done ? 'done' : ''}">${esc(stripWiki(rest))}</span>
    </div>`;
  }).join('') || '<div class="empty">برنامه‌ای نیست.</div>';

  $('#freezerList').textContent = (k.freezer || []).join(' · ') || '—';
}

// ------------------------------------------------------------------ shopping

function allShopItems() {
  const out = [];
  for (const s of state.shopping || []) {
    for (const i of s.items) if (!i.done) out.push({ ...i, group: i.group || null });
    for (const g of s.groups) for (const i of g.items) if (!i.done) out.push({ ...i, group: i.group || g.title });
  }
  return out;
}

/**
 * Add a shopping item. Unknown items raise needsCategory; the ask-once dialog
 * collects a category and the retry (with an explicit group) teaches the
 * backend map for next time.
 */
async function addShoppingItem(text, { group = null, note = '', link = '' } = {}) {
  let result = await op({
    op: 'shop.add',
    text,
    section: 'لیست خرید',
    group,
    note,
    link,
  });
  if (result && result.needsCategory) {
    const d = await dialog({
      title: 'دستهٔ «' + text + '»',
      fields: [
        { name: 'category', label: 'دسته', type: 'select', options: SHOP_CATEGORIES, value: SHOP_CATEGORIES[0] },
      ],
      okLabel: 'اضافه کن',
    });
    if (!d) return null;
    result = await op({
      op: 'shop.add',
      text,
      section: 'لیست خرید',
      group: d.category,
      note,
      link,
    });
  }
  return result;
}

function shopItemRow(ref, { showGroup = false } = {}) {
  const idx = shopRefs.length;
  const label = ref.label || ref.text;
  shopRefs.push({
    text: ref.text,
    label,
    note: ref.note || '',
    link: ref.link || '',
    group: ref.group || null,
    starred: !!ref.starred,
    low: !!ref.low,
  });
  const note = ref.note || '';
  const link = ref.link || '';
  return `<li class="shop-row${ref.low ? ' low' : ''}">
    <button class="check ${ref.done ? 'on' : ''}" data-act="${ref.done ? 'noop' : 'purchase'}" data-i="${idx}" aria-label="${ref.done ? 'خریده شد' : 'خرید شد'}">✓</button>
    <div class="shop-main">
      <div class="shop-line">
        <span class="item-text ${ref.done ? 'done' : ''}">${esc(label)}</span>
        ${ref.low ? '<span class="badge low">در حال اتمام</span>' : ''}
        ${ref.starred ? '<span class="badge star">ضروری</span>' : ''}
        ${showGroup && ref.group ? `<span class="shop-cat-tag">${esc(ref.group)}</span>` : ''}
      </div>
      ${(note || link) ? `<div class="shop-note">${esc(note)}${link ? `${note ? ' · ' : ''}<a href="${esc(link)}" target="_blank" rel="noopener">لینک</a>` : ''}</div>` : ''}
    </div>
    <button class="icon-btn star-btn ${ref.starred ? 'on' : ''}" data-act="star" data-i="${idx}" title="${ref.starred ? 'حذف از ضروری‌ها' : 'ستاره: ضروری'}" aria-label="${ref.starred ? 'حذف ستاره' : 'ستاره'}" aria-pressed="${ref.starred ? 'true' : 'false'}">${ref.starred ? '★' : '☆'}</button>
    <button class="icon-btn" data-act="note" data-i="${idx}" title="یادداشت">✎</button>
    <button class="icon-btn" data-act="remove" data-i="${idx}" title="حذف">×</button>
  </li>`;
}

function shopBlock(title, icon, items, cls, showGroup) {
  if (!items.length) return '';
  return `<section class="shop-block ${cls}">
    <div class="shop-block-head">
      <span class="shop-block-icon" aria-hidden="true">${icon}</span>
      <h4>${title}</h4>
      <span class="badge">${items.length}</span>
    </div>
    <ul class="item-list with-check">${items.map((i) => shopItemRow(i, { showGroup })).join('')}</ul>
  </section>`;
}

function renderShopping() {
  shopRefs = [];
  const all = allShopItems();
  const starred = all.filter((i) => i.starred);
  const low = all.filter((i) => i.low && !i.starred);
  const rest = all.filter((i) => !i.starred && !i.low);
  const groups = [];
  for (const s of state.shopping || []) {
    for (const g of s.groups || []) {
      const items = rest.filter((i) => i.group === g.title);
      if (items.length) groups.push({ title: g.title, items });
    }
  }
  const loose = rest.filter((i) => !i.group);
  if (loose.length) groups.push({ title: 'بدون دسته', items: loose });

  const body = [];
  body.push(shopBlock('ضروری', '★', starred, 'priority', true));
  body.push(shopBlock('در حال اتمام', '!', low, 'low', true));
  for (const g of groups) {
    body.push(`<section class="shop-cat">
      <div class="shop-cat-head">
        <span class="shop-cat-icon" aria-hidden="true">${SHOP_ICONS[g.title] || '•'}</span>
        <h4>${esc(g.title)}</h4>
        <span class="badge">${g.items.length}</span>
      </div>
      <ul class="item-list with-check">${g.items.map((i) => shopItemRow(i)).join('')}</ul>
    </section>`);
  }

  $('#shopGroups').innerHTML = all.length
    ? `<div class="card shop-card">
        <div class="shop-head">
          <div>
            <h3>لیست خرید</h3>
          </div>
          <span class="badge">${all.length} قلم</span>
        </div>
        ${body.join('')}
      </div>`
    : '<div class="card"><div class="empty">لیست خرید خالی است.</div></div>';

  const purchased = state.purchased || [];
  const pcount = purchased.reduce((n, p) => n + p.items.length + p.groups.reduce((m, g) => m + g.items.length, 0), 0);
  const sum = $('#purchasedDetails summary h3');
  if (sum) sum.textContent = 'خریده‌شده‌ها (' + pcount + ')';
  $('#purchasedBox').innerHTML = purchased.length ? purchased.map((p) => `
    <div class="group-title">${esc(p.title.replace('خریده شد — ', ''))}</div>
    ${p.groups.map((g) => `<div class="hero-sub" style="margin-top:6px">${esc(g.title)}</div>
      <div style="font-size:var(--fs-m);color:var(--muted)">☑ ${esc(g.items.join(' · '))}</div>`).join('')}
    ${p.items.length ? `<div style="font-size:var(--fs-m);color:var(--muted);margin-top:6px">☑ ${esc(p.items.join(' · '))}</div>` : ''}
  `).join('') : '<div class="empty">هنوز چیزی تیک نخورده.</div>';
  renderDepleted();
}

$('#shopJsonImport')?.addEventListener('click', async () => {
  const input = $('#shopJsonInput');
  try {
    const payload = JSON.parse(input.value);
    const result = await op({ op: 'shop.import', ...payload });
    input.value = '';
    await refresh();
    const missing = result?.needsCategory || [];
    toast(`${result?.added || 0} قلم اضافه شد${missing.length ? `؛ دسته لازم: ${missing.join('، ')}` : ''}`);
  } catch (err) {
    toast(err.message || 'JSON معتبر نیست');
  }
});

function depletedNote(it) {
  const qty = it.props['مقدار'] || '';
  return qty ? `از تمام‌شده‌ها — ${qty}` : 'از تمام‌شده‌ها';
}

function depletedTopRow(it, idx) {
  const qty = it.props['مقدار'] || '';
  const date = it.props['تاریخ'] || '';
  const metaBits = [...(qty ? [esc(qty)] : []), ...(date ? [datel(date)] : [])].join(' · ');
  return `<li class="shop-row">
    <button class="check" data-dep-top-act="bought" data-i="${idx}" aria-label="خرید شد">✓</button>
    <div class="shop-main">
      <div class="shop-line">
        <span class="item-text">${esc(it.name)}</span>
        ${it.section ? `<span class="shop-cat-tag">${esc(it.section)}</span>` : ''}
      </div>
      ${metaBits ? `<div class="shop-note">${metaBits}</div>` : ''}
    </div>
    <button class="icon-btn" data-dep-top-act="shop" data-i="${idx}" title="به خرید" aria-label="به خرید">＋</button>
    <button class="icon-btn" data-dep-top-act="rm" data-i="${idx}" title="حذف" aria-label="حذف">×</button>
  </li>`;
}

function renderDepleted() {
  depRefs = [];
  depTopRefs = [];
  const d = state.depleted || { active: [], bought: [] };
  const pending = [];
  for (const s of state.shopping) {
    for (const i of s.items) if (!i.done) pending.push(i.label || i.text);
    for (const g of s.groups) for (const i of g.items) if (!i.done) pending.push(i.label || i.text);
  }
  const base = (t) => String(t).split(/\s+—\s+/)[0].trim();
  const norm = (t) => String(t).replace(/[\u200c\u2066-\u2069\s]/g, '');
  const inShop = (name) => pending.some((t) => norm(base(t)) === norm(name));

  const top = d.active.filter((it) => it.essential && !inShop(it.name));
  $('#shopDepleted').innerHTML = top.length ? `<div class="card shop-depleted-card">
    <div class="shop-head">
      <div>
        <h3>تمام‌شده‌های مهم</h3>
      </div>
      <span class="badge">${top.length} قلم</span>
    </div>
    <ul class="item-list with-check">${top.map((it) => {
      const i = depTopRefs.length;
      depTopRefs.push(it);
      return depletedTopRow(it, i);
    }).join('')}</ul>
  </div>` : '';

  const count = d.active.length;
  $('#depletedCount').textContent = count ? String(count) : '';

  $('#depletedList').innerHTML = count ? `<ul class="item-list">${d.active.map((it) => {
    const i = depRefs.length;
    depRefs.push(it);
    const qty = it.props['مقدار'] || '';
    const date = it.props['تاریخ'] || '';
    const why = it.props['دلیل'] || '';
    const meta = [...(date ? [`<span dir="ltr">${esc(date)}</span>`] : []), ...(it.essential ? ['ضروری'] : [])].join(' · ');
    return `<li><div style="flex:1;min-width:0">
        <div class="row between"><span class="item-text">${esc(it.name)}</span>${meta ? `<span class="badge">${esc(meta)}</span>` : ''}</div>
        ${(qty || why) ? `<div class="hero-sub">${esc([qty, why].filter(Boolean).join(' · '))}</div>` : ''}
      </div>
      ${inShop(it.name) ? '<span class="badge ok">در لیست خرید</span>' : `<button class="btn ghost" data-dep-act="shop" data-i="${i}" style="padding:4px 10px;font-size:var(--fs-s)">به خرید</button>`}
      <button class="btn ghost" data-dep-act="bought" data-i="${i}" style="padding:4px 10px;font-size:var(--fs-s)">خریدم</button>
      <button class="icon-btn" data-dep-act="rm" data-i="${i}" title="حذف از فهرست">×</button>
    </li>`;
  }).join('')}</ul>` : '<div class="empty">چیزی اینجا نیست.</div>';

  const bought = d.bought || [];
  const arch = $('#depletedArchive');
  if (arch) arch.style.display = bought.length ? '' : 'none';
  $('#depletedBought').innerHTML = bought.slice(-12).reverse().map((it) => `
    <div class="row between" style="font-size:var(--fs-s);color:var(--muted);padding:3px 0">
      <span>☑ ${esc(it.name)}</span><span>${it.props['خرید'] ? datel(it.props['خرید']) : ''}</span>
    </div>`).join('');
}

async function depletedAction(act, it) {
  if (!it) return;
  try {
    if (act === 'shop') {
      const res = await addShoppingItem(it.name, { note: depletedNote(it) });
      if (res) toast('به لیست خرید اضافه شد' + (res.group ? ' · ' + res.group : ''));
    } else if (act === 'bought') {
      await api('/api/op', { op: 'depleted.bought', name: it.name });
      await loadState();
      toast('«' + it.name + '» خریداری شد');
    } else if (act === 'rm') {
      await api('/api/op', { op: 'depleted.remove', name: it.name });
      await loadState();
      toast('از فهرست حذف شد', {
        action: {
          label: 'واگرد',
          run: async () => {
            await api('/api/op', {
              op: 'depleted.add',
              name: it.name,
              qty: it.props['مقدار'] || '',
              why: it.props['دلیل'] || 'تمام شد',
              section: it.section || '',
            });
            await loadState();
          },
        },
      });
    }
  } catch (e) { toast(e.message, { bad: true }); }
}

$('#depletedList').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-dep-act]');
  if (!btn) return;
  await depletedAction(btn.dataset.depAct, depRefs[Number(btn.dataset.i)]);
});

$('#shopDepleted').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-dep-top-act]');
  if (!btn) return;
  await depletedAction(btn.dataset.depTopAct, depTopRefs[Number(btn.dataset.i)]);
});

$('#shopGroups').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-act]');
  if (!btn) return;
  const ref = shopRefs[Number(btn.dataset.i)];
  if (!ref) return;
  const act = btn.dataset.act;
  if (act === 'noop') return;
  try {
    if (act === 'purchase') {
      await purchaseFlow(ref);
    } else if (act === 'star') {
      await api('/api/op', { op: 'shop.star', text: ref.text, starred: !ref.starred });
      await loadState();
      toast(ref.starred ? 'از ضروری‌ها برداشته شد' : 'به ضروری‌ها اضافه شد');
    } else if (act === 'note') {
      const d = await dialog({
        title: 'یادداشت — ' + ref.label,
        fields: [
          { name: 'note', label: 'یادداشت', value: ref.note || '', placeholder: 'برند یا جای قفسه' },
          { name: 'link', label: 'لینک', value: ref.link || '', placeholder: 'https://...' },
        ],
        okLabel: 'ذخیره',
      });
      if (!d) return;
      await api('/api/op', { op: 'shop.note', text: ref.text, note: (d.note || '').trim(), link: (d.link || '').trim() });
      await loadState();
      toast('یادداشت ذخیره شد');
    } else if (act === 'remove') {
      await api('/api/op', { op: 'shop.remove', text: ref.text });
      await loadState();
      toast('«' + ref.label + '» حذف شد', {
        action: {
          label: 'واگرد',
          run: async () => {
            await api('/api/op', { op: 'shop.add', text: ref.label, note: ref.note, link: ref.link, section: 'لیست خرید', group: ref.group });
            if (ref.starred) await api('/api/op', { op: 'shop.star', text: ref.label, starred: true });
            if (ref.low) await api('/api/op', { op: 'inv.low', name: ref.label, low: true });
            await loadState();
            toast('برگشت');
          },
        },
      });
    }
  } catch (e) { toast(e.message, { bad: true }); }
});

async function purchaseFlow(ref) {
  const defaultCategory = ref.group === 'شخصی'
    ? 'شخصی'
    : ref.group === 'خانه و نظافت'
      ? 'خانه — مصرفی'
      : ref.group === 'ابزار آشپزخانه'
        ? 'خانه — غیرمصرفی'
        : 'خوراک';
  const d = await dialog({
    title: 'خرید شد — ' + ref.label,
    fields: [
      { name: 'price', label: 'قیمت (فرانک)', placeholder: 'مثلاً 2.50' },
      { name: 'store', label: 'فروشگاه', type: 'select', options: ['لیدل', 'آلدی', 'میگروس', 'اوتوز', 'اکشن', 'ییسک', 'دیکاتلون', 'H&M', 'نیویورکر', 'C&A', 'متفرقه'], value: 'لیدل' },
      { name: 'category', label: 'دسته', type: 'select', options: ['خوراک', 'خانه — مصرفی', 'خانه — غیرمصرفی', 'شخصی', 'بیرون‌خوراک', 'بهداشت', 'حمل‌ونقل', 'تحصیل', 'سرگرمی', 'چلسمه'], value: defaultCategory },
    ],
    okLabel: 'ثبت خرید',
    extra: '<button type="button" class="btn ghost" data-skip>فقط تیک بزن</button>',
  });
  if (!d) return;
  await api('/api/op', { op: 'shop.purchase', text: ref.text, group: ref.group });
  const price = d.price ? Number(faToEn(d.price).replace(/[^\d.]/g, '')) : 0;
  const addedExpense = !d.skip && price > 0;
  if (addedExpense) {
    await api('/api/op', { op: 'expense.add', store: d.store, category: d.category, item: ref.text, amount: price });
  }
  await loadState();
  if (addedExpense) {
    const idx = monthIndexForDate(state.today);
    if (idx >= 0) { expMonth = idx; renderExpenses(); }
  }
  toast(price > 0 ? `ثبت شد · ${num(price)} فرانک` : 'تیک خورد');
}

$('#quickForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const input = $('#quickInput');
  const text = input.value.trim();
  if (!text) return;
  try {
    const res = await addShoppingItem(text);
    if (!res) return;
    input.value = '';
    toast('به لیست اضافه شد' + (res.group ? ' · ' + res.group : ''));
  } catch (e) { toast(e.message, { bad: true }); }
});

// ------------------------------------------------------------------ quick sheet

$('#fab').addEventListener('click', () => { $('#quickSheet').hidden = false; });
$('#quickSheet').addEventListener('click', closeQuickSheet);
$$('[data-quick-cancel]').forEach((b) => b.addEventListener('click', closeQuickSheet));
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('#quickSheet').hidden) closeQuickSheet();
});

function closeQuickSheet() { $('#quickSheet').hidden = true; }

$$('[data-quick]').forEach((btn) => btn.addEventListener('click', async () => {
  const kind = btn.dataset.quick;
  closeQuickSheet();
  if (kind === 'shop') {
    const d = await dialog({
      title: 'به لیست خرید',
      fields: [{ name: 'text', label: 'نام قلم', placeholder: 'دستمال کاغذی' }],
      okLabel: 'اضافه کن',
    });
    if (!d || !d.text) return;
    try {
      const res = await addShoppingItem(d.text.trim());
      if (res) toast('اضافه شد: ' + d.text.trim() + (res.group ? ' · ' + res.group : ''));
    } catch (e) { toast(e.message, { bad: true }); }
  } else if (kind === 'inv') {
    await quickInventory();
  } else if (kind === 'exp') {
    await quickExpense();
  }
}));

async function quickInventory() {
  const sections = (state.inventory || []).map((s) => s.title);
  const d = await dialog({
    title: 'به موجودی',
    fields: [
      { name: 'name', label: 'نام قلم', placeholder: 'مانند: پنیر خامـه‌ای' },
      { name: 'qty', label: 'مقدار (اختیاری)', placeholder: 'مانند: ۱ بسته' },
      { name: 'exp', label: 'مصرف تا (اختیاری)', placeholder: '2026-11-15' },
    ],
    okLabel: 'اضافه کن',
  });
  if (!d || !d.name) return;
  const props = {};
  if (d.qty) props['مقدار'] = d.qty;
  if (d.exp) props['مصرف'] = d.exp;
  try {
    const res = await addInventoryItem(d.name.trim(), { section: '', props });
    if (!res) return;
    toast('به موجودی اضافه شد' + (res.section ? ' · ' + res.section : ''));
  } catch (e) { toast(e.message, { bad: true }); }
}

async function quickExpense() {
  const today = state.today;
  const d = await dialog({
    title: 'ثبت خرج',
    fields: [
      { name: 'item', label: 'قلم', placeholder: 'مانند: نان' },
      { name: 'amount', label: 'مبلغ (فرانک)', placeholder: '2.50' },
      { name: 'store', label: 'فروشگاه', type: 'select', options: ['لیدل', 'آلدی', 'میگروس', 'اوتوز', 'اکشن', 'ییسک', 'دیکاتلون', 'H&M', 'نیویورکر', 'C&A', 'متفرقه'], value: 'لیدل' },
      { name: 'category', label: 'دسته', type: 'select', options: ['خوراک', 'خانه — مصرفی', 'خانه — غیرمصرفی', 'شخصی', 'بیرون‌خوراک', 'بهداشت', 'حمل‌ونقل', 'تحصیل', 'سرگرمی', 'چلسمه', 'برگشتی'], value: 'خوراک' },
      { name: 'date', label: 'تاریخ', value: today },
    ],
    okLabel: 'ثبت',
  });
  if (!d || !d.item || !d.amount) { if (d) toast('قلم و مبلغ لازم است', { bad: true }); return; }
  try {
    await op({
      op: 'expense.add',
      store: d.store,
      category: d.category,
      item: d.item,
      amount: Number(faToEn(d.amount).replace(/[^\d.]/g, '')),
      date: d.date || today,
    });
    const idx = monthIndexForDate(d.date || today);
    if (idx >= 0) { expMonth = idx; }
    setTab('expenses');
    if (idx >= 0) { renderExpenses(); }
    toast('ثبت شد');
  } catch (e) { toast(e.message, { bad: true }); }
}

// ------------------------------------------------------------------ inventory

/**
 * Add an inventory item. Unknown sections raise needsCategory; the ask-once
 * dialog lists the existing sections and the retry (with an explicit section)
 * teaches the backend map for next time.
 */
async function addInventoryItem(name, { section = '', props = {} } = {}) {
  let result = await op({ op: 'inv.add', name, section, props });
  if (result && result.needsCategory) {
    const options = (state.inventory || []).map((s) => s.title);
    const d = await dialog({
      title: 'دستهٔ «' + name + '»',
      fields: [
        { name: 'category', label: 'دسته', type: 'select', options, value: options[0] },
      ],
      okLabel: 'اضافه کن',
    });
    if (!d) return null;
    result = await op({ op: 'inv.add', name, section: d.category, props });
  }
  return result;
}

function renderInventory() {
  invRefs = [];
  const q = ($('#invSearch').value || '').trim();
  const total = state.inventory.reduce((n, s) => n + s.items.length, 0);
  const lowCount = state.inventory.reduce((n, s) => n + s.items.filter((it) => it.low).length, 0);
  $('#invCount').textContent = `${total} قلم در ${state.inventory.length} دسته${lowCount ? ` · ${lowCount} در حال اتمام` : ''}`;

  const html = state.inventory.map((s) => {
    const items = s.items.filter((it) => !q || it.name.includes(q) || (it.props['جزئیات'] || it.props['مقدار'] || '').includes(q));
    if (!items.length) return '';
    return `<div class="card inv-card">
      <h3>${esc(s.title)} <span class="badge">${items.length}</span></h3>
      <ul class="item-list inv-list">
        ${items.map((it) => {
          const idx = invRefs.length;
          invRefs.push({ name: it.name, section: s.title, props: it.props, low: !!it.low });
          const details = it.props['جزئیات'] || it.props['مقدار'] || '';
          const price = it.props['قیمت'] || '';
          return `<li class="inv-row">
            <div class="inv-main">
              <div class="inv-top">
                <span class="item-text" role="button" data-inv-edit="${idx}" style="cursor:pointer">${esc(it.name)}</span>
                <div class="inv-actions">
                  <button class="low-toggle${it.low ? ' on' : ''}" data-inv-low="${idx}" type="button" title="${it.low ? 'برداشتن از لیست کم‌موجودی' : 'در حال اتمام است؛ به خرید اضافه شود'}" aria-label="${it.low ? 'دیگر کم نیست' : 'در حال اتمام'}">${it.low ? '✓ کم' : 'کم'}</button>
                  <button class="icon-btn" data-inv-edit="${idx}" title="ویرایش">✎</button>
                  <button class="icon-btn" data-inv-del="${idx}" title="حذف">×</button>
                </div>
              </div>
              <div class="inv-meta">
                ${it.low ? '<span class="badge low">در حال اتمام</span>' : ''}
                ${details ? `<span class="badge">${esc(details)}</span>` : ''}
                ${price ? `<span class="badge">${esc(price)} CHF</span>` : ''}
              </div>
            </div>
          </li>`;
        }).join('')}
      </ul>
    </div>`;
  }).join('');
  $('#invSections').innerHTML = html || '<div class="card"><div class="empty">چیزی پیدا نشد.</div></div>';

  const sel = $('#invSection');
  const current = sel.value;
  sel.innerHTML = '<option value="">خودکار</option>' + state.inventory.map((s) => `<option>${esc(s.title)}</option>`).join('');
  if (current && Array.from(sel.options).some((o) => o.value === current)) sel.value = current;
}

$('#invSearch').addEventListener('input', renderInventory);

$('#invSections').addEventListener('click', async (ev) => {
  const edit = ev.target.closest('[data-inv-edit]');
  const del = ev.target.closest('[data-inv-del]');
  const low = ev.target.closest('[data-inv-low]');
  try {
    if (low) {
      const it = invRefs[Number(low.dataset.invLow)];
      await api('/api/op', { op: 'inv.low', name: it.name, low: !it.low });
      await loadState();
      toast(it.low ? 'از لیست کم‌موجودی برداشته شد' : '«' + it.name + '» به لیست خرید اضافه شد');
      return;
    }
    if (edit) {
      const it = invRefs[Number(edit.dataset.invEdit)];
      const d = await dialog({
        title: 'ویرایش — ' + it.name,
        fields: [
          { name: 'جزئیات', label: 'جزئیات (برند، وزن، بسته‌بندی)', value: it.props['جزئیات'] || it.props['مقدار'] || '' },
          { name: 'قیمت', label: 'قیمت (CHF)', value: it.props['قیمت'] || '' },
          { name: 'مصرف', label: 'مصرف تا', value: it.props['مصرف'] || '' },
          { name: 'انقضا', label: 'انقضا', value: it.props['انقضا'] || '' },
        ],
        okLabel: 'ذخیره',
      });
      if (!d) return;
      for (const key of ['جزئیات', 'قیمت', 'مصرف', 'انقضا']) {
        if ((it.props[key] || '') !== (d[key] || '')) {
          await api('/api/op', { op: 'inv.set', name: it.name, prop: key, value: d[key] });
        }
      }
      await loadState();
      toast('ذخیره شد');
    }
    if (del) {
      const it = invRefs[Number(del.dataset.invDel)];
      await api('/api/op', { op: 'inv.remove', name: it.name });
      await loadState();
      toast('«' + it.name + '» حذف شد', {
        action: {
          label: 'واگرد',
          run: async () => {
            await api('/api/op', { op: 'inv.add', name: it.name, section: it.section, props: it.props });
            if (it.low) await api('/api/op', { op: 'inv.low', name: it.name, low: true });
            await api('/api/op', { op: 'depleted.remove', name: it.name });
            await loadState();
            toast('برگشت');
          },
        },
      });
    }
  } catch (e) { toast(e.message, { bad: true }); }
});

$('#invForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = $('#invName').value.trim();
  if (!name) return;
  const props = {};
  const qty = $('#invQty').value.trim();
  const exp = $('#invExp').value.trim();
  if (qty) props['جزئیات'] = qty;
  const price = $('#invPrice').value.trim();
  if (price) props['قیمت'] = price;
  if (exp) props['مصرف'] = exp.replace('مصرف:', '').trim();
  try {
    const res = await addInventoryItem(name, { section: $('#invSection').value, props });
    if (!res) return;
    $('#invName').value = ''; $('#invQty').value = ''; $('#invPrice').value = ''; $('#invExp').value = '';
    toast('اضافه شد' + (res.section ? ' · ' + res.section : ''));
  } catch (e) { toast(e.message, { bad: true }); }
});

// ------------------------------------------------------------------ expenses

function stored0(ex) {
  return ex.stored && ex.stored.total != null ? ex.stored.total : ex.computed.total;
}

const GREG_MONTHS_FA = ['ژانویه', 'فوریه', 'مارس', 'آوریل', 'مه', 'ژوئن', 'ژوئیه', 'اوت', 'سپتامبر', 'اکتبر', 'نوامبر', 'دسامبر'];
let expMonth = null;
let expFilter = '';

function monthParts(title) {
  const p = String(title || '').trim().split(/\s+/);
  const m = GREG_MONTHS_FA.indexOf(p[0]);
  const y = Number(faToEn(p[1] || '').replace(/[^\d]/g, ''));
  return { y, m };
}

function monthIndexForDate(date) {
  const match = String(date || '').match(/^(\d{4})-(\d{2})/);
  if (!match) return -1;
  const key = `${match[1]}-${match[2]}`;
  return (state.expenses?.months || []).findIndex((mo) => {
    const { y, m } = monthParts(mo.title);
    return y && `${y}-${String(m + 1).padStart(2, '0')}` === key;
  });
}

function monthDays(y, m) {
  return m < 0 ? 31 : new Date(y, m + 1, 0).getDate();
}

function kpi(label, value, sub, tone = '') {
  return `<div class="kpi ${tone}">
    <span class="kpi-label">${label}</span>
    <span class="kpi-value">${value}</span>
    ${sub ? `<span class="kpi-sub">${sub}</span>` : ''}
  </div>`;
}

function renderExpenses() {
  const base = state.expenses;
  if (!base) return;
  const months = base.months || [];
  const today = String(state.today || '');
  if (expMonth == null || expMonth > months.length - 1) {
    const current = monthIndexForDate(today);
    expMonth = current >= 0 ? current : Math.max(0, months.length - 1);
  }
  const ex = { ...(months[expMonth] || base), months, selected: expMonth };

  $('#expTitle').textContent = ex.title;
  const total = stored0(ex);
  const food = ex.computed.byCategory['خوراک'] || 0;
  const homeConsumable = ex.computed.byCategory['خانه — مصرفی'] || 0;
  const homeDurable = ex.computed.byCategory['خانه — غیرمصرفی'] || 0;
  const home = homeConsumable + homeDurable + (ex.computed.byCategory['خانه'] || 0);
  const net = total - (ex.refundsTotal || 0);
  const pct = (v) => total ? `${Math.round((v / total) * 100)}٪ از جمع` : '';
  const { y, m } = monthParts(ex.title);
  const isCurrent = y && today.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`);
  const monthPrefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  const startDay = ex.startDate && ex.startDate.startsWith(monthPrefix) ? Number(ex.startDate.slice(8, 10)) : 1;
  const elapsed = isCurrent
    ? Math.max(1, Number(today.slice(8, 10)) - startDay + 1)
    : Math.max(1, monthDays(y, m) - startDay + 1);
  const avg = elapsed > 0 ? total / elapsed : 0;
  const projection = avg * Math.max(0, monthDays(y, m) - startDay + 1);
  const biggest = ex.rows.slice().sort((a, b) => b.amount - a.amount)[0];

  const startLabel = ex.startDate
    ? `${faInt(Number(ex.startDate.slice(8, 10)))} ${GREG_MONTHS_FA[Number(ex.startDate.slice(5, 7)) - 1] || ''}`
    : '';
  $('#expMonthHint').textContent = `${months.length} ماه ثبت‌شده${startLabel ? ` · ثبت از ${startLabel}` : ''}`;
  $('#expMonths').innerHTML = months.map((mo, i) => `<button type="button" class="month-chip ${i === expMonth ? 'on' : ''}" data-i="${i}">
      <span>${esc(mo.title)}</span>
      <span class="v">${num(mo.computed.total)}</span>
    </button>`).join('');
  $('#expMonths').querySelectorAll('.month-chip').forEach((b) => {
    b.onclick = () => { expMonth = Number(b.dataset.i); renderExpenses(); };
  });

  $('#expKpis').innerHTML = [
    kpi('خرج خالص', num(net), 'بعد از برگشتی', 'ok'),
    kpi('جمع خام', num(total), 'با برگشتی'),
    kpi('خوراک', num(food), pct(food)),
    kpi('خانه', num(home), `مصرفی ${num(homeConsumable)} · غیرمصرفی ${num(homeDurable)}`),
    kpi('میانگین روزانه', num(avg), `${num(elapsed)} روز ثبت‌شده`),
    isCurrent
      ? kpi('پیش‌بینی پایان ماه', num(projection), 'با همین روند', 'warn')
      : kpi('بزرگ‌ترین خرید', biggest ? num(biggest.amount) : '—', biggest ? esc(biggest.item) : ''),
  ].join('');

  const cats = { ...ex.computed.byCategory };
  delete cats['برگشتی'];
  bars($('#expBars2'), cats);
  $('#expStores').innerHTML = Object.entries(ex.computed.byStore).map(([s, v]) => `<span>${esc(s)} ${num(v)}</span>`).join('');

  const groups = {};
  for (const r of ex.rows) {
    if (r.category === 'برگشتی') continue;
    (groups[r.category] = groups[r.category] || []).push(r);
  }
  const sum = (a) => a.reduce((n, r) => n + r.amount, 0);
  $('#expTop').innerHTML = Object.entries(groups)
    .sort((a, b) => sum(b[1]) - sum(a[1]))
    .map(([cat, list]) => {
      const top = list.slice().sort((a, b) => b.amount - a.amount).slice(0, 3);
      return `<div class="top-cat">
        <div class="top-cat-head"><span class="tag">${esc(cat)}</span><span>${num(sum(list))}</span></div>
        ${top.map((r) => `<div class="top-item"><span>${esc(r.item)}</span><span>${num(r.amount)}</span></div>`).join('')}
      </div>`;
    }).join('') || '<div class="empty">ردیفی نیست.</div>';

  const refunds = ex.refunds || [];
  const debts = ex.debts || [];
  const paidDebts = ex.paidDebts || [];
  $('#expAdjust').innerHTML = `
    <div class="adjust-row"><span>برگشتی</span><span class="v ok">${num(ex.refundsTotal || 0)}</span></div>
    ${refunds.map((r) => `<div class="top-item"><span>${esc(r.item)}</span><span>${num(r.amount)}</span></div>`).join('')}
    <div class="adjust-row" style="margin-top:12px"><span>بدهی پرداخت‌نشده</span><span class="v danger">${num(ex.debtsTotal || 0)}</span></div>
    ${debts.map((r) => `<div class="top-item"><span>${esc(r.item)}</span><span>${num(r.amount)}</span></div>`).join('') || '<div class="empty">بدهی پرداخت‌نشده‌ای نیست.</div>'}
    ${paidDebts.length ? `<details class="debt-paid">
      <summary>تسویه‌شده · ${num(ex.paidDebtsTotal || 0)} فرانک</summary>
      ${paidDebts.map((r) => `<div class="top-item"><span>${esc(r.item)}</span><span>${num(r.amount)}</span></div>`).join('')}
    </details>` : ''}`;

  $('#expCount').textContent = `${ex.rows.length} ردیف`;
  const stored = ex.stored && ex.stored.total;
  const mismatch = stored != null && Math.abs(stored - ex.computed.total) > 0.005;
  const box = $('#expMismatch');
  box.style.display = mismatch ? 'block' : 'none';
  if (mismatch) {
    box.innerHTML = `جمع ذخیره‌شده ${num(stored)} است، ولی جمع ردیف‌ها ${num(ex.computed.total)} می‌شود.
      <br><button class="mini-btn" id="fixTotals" style="margin-top:6px">بازنویسی جمع‌ها</button>`;
    $('#fixTotals').onclick = async () => {
      const d = await dialog({
        title: 'بازنویسی جمع‌ها',
        hint: `جمع ثبت‌شده (${num(stored)}) به جمع ردیف‌ها (${num(ex.computed.total)}) عوض می‌شود.`,
        okLabel: 'بازنویسی',
      });
      if (!d) return;
      try { await api('/api/op', { op: 'expense.recompute' }); await loadState(); toast('جمع‌ها بازنویسی شد'); }
      catch (e) { toast(e.message, { bad: true }); }
    };
  }

  const q = expFilter.trim();
  const rows = ex.rows.filter((r) => !q || `${r.item} ${r.store} ${r.category}`.includes(q));
  $('#expTable').innerHTML = `
    <thead><tr><th>تاریخ</th><th>فروشگاه</th><th>دسته</th><th>قلم</th><th class="num">مبلغ</th></tr></thead>
    <tbody>${rows.slice().reverse().map((r) => `<tr>
      <td>${datel(r.date)}</td><td>${esc(r.store)}</td><td>${esc(r.category)}</td>
      <td>${esc(r.item)}</td><td class="num">${num(r.amount)}</td></tr>`).join('')}</tbody>`;

  if (!$('#expDate').value) $('#expDate').value = state.today;
}

$('#expSearch').addEventListener('input', (ev) => {
  expFilter = ev.target.value || '';
  renderExpenses();
});

$('#expForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const item = $('#expItem').value.trim();
  const amount = $('#expAmount').value.trim();
  if (!item || !amount) return toast('قلم و مبلغ لازم است', { bad: true });
  const date = $('#expDate').value.trim() || state.today;
  try {
    await op({
      op: 'expense.add',
      store: $('#expStore').value,
      category: $('#expCat').value,
      item,
      amount: Number(faToEn(amount).replace(/[^\d.]/g, '')),
      date,
    });
    const idx = monthIndexForDate(date);
    if (idx >= 0) { expMonth = idx; renderExpenses(); }
    $('#expItem').value = ''; $('#expAmount').value = '';
    toast('ثبت شد');
  } catch (e) { toast(e.message, { bad: true }); }
});

// ------------------------------------------------------------------ receipts

let receiptBusy = false;

async function uploadReceipt(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const type = file.type || ({ heic: 'image/heic', heif: 'image/heif', png: 'image/png', webp: 'image/webp' }[ext] || 'image/jpeg');
  const res = await fetch('/api/receipt', { method: 'POST', headers: { 'Content-Type': type }, body: file });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok || data.error) throw new Error(data.error || 'خواندن رسید نشد');
  return { ...data, preview: '/receipts/' + encodeURIComponent(data.name) };
}

function receiptDialog(item) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'overlay';
    wrap.innerHTML = `<div class="dialog receipt" role="dialog" aria-modal="true">
      <h3>رسید خوانده شد</h3>
      <div class="receipt-preview"><img src="${item.preview}" alt="" onerror="this.style.display='none'"></div>
      <label style="display:block;font-size:var(--fs-s);color:var(--muted);margin-bottom:4px">متن خوانده‌شده</label>
      <textarea class="receipt-text" dir="ltr" rows="12"></textarea>
      ${item.warning ? `<p class="hero-sub" style="color:var(--warn);margin:6px 0 0">${esc(item.warning)}</p>` : ''}
      <div class="actions">
        <button type="button" class="btn ghost" data-cancel>انصراف</button>
        <button type="button" class="btn" data-send>ثبت در خرج‌ها</button>
      </div>
    </div>`;
    document.body.appendChild(wrap);
    const ta = wrap.querySelector('textarea');
    ta.value = item.text || '';
    const close = (val) => { wrap.remove(); resolve(val); };
    wrap.querySelector('[data-cancel]').onclick = () => close(null);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(null); });
    wrap.querySelector('[data-send]').onclick = () => close({ text: ta.value.trim() });
    ta.focus();
  });
}

async function handleReceiptFile(file) {
  if (receiptBusy || !file) return;
  if (state && state.basic) { toast('در نسخهٔ پایه خواندن رسید غیرفعال است', { bad: true }); return; }
  receiptBusy = true;
  const btn = $('#receiptPick');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'در حال خواندن…';
  let item = null;
  try {
    toast('خواندن رسید…');
    item = await uploadReceipt(file);
    const d = await receiptDialog(item);
    if (!d) return;
    await api('/api/receipt/note', { path: item.note, text: d.text });
    const excerpt = (d.text || '').slice(0, 1200);
    const prompt = [
      'رسید خرید (عکس پیوست).',
      `متن کامل در این فایل است: ${item.noteRel}`,
      `عکس: ${item.rel}`,
      '',
      ...(excerpt ? ['متن خوانده‌شده:', '---', excerpt, '---'] : []),
      d.text
        ? 'لطفاً اقلام را با دسته‌بندی در خرج‌های اپ (SQLite) ثبت کن، جمع را با اقلام چک کن، و اگر فروشگاه/تاریخ/مبلغ کل یا دسته‌بندی مبهم بود بپرس.'
        : 'متن خوانده نشد؛ اگر می‌توانی عکس را ببین، خودت اقلام را بخوان و در خرج‌های اپ (SQLite) ثبت کن.',
      'اگر می‌توانی عکس را ببینی، برای اطمینان از مبلغ کل از عکس هم استفاده کن.',
    ].join('\n');
    const sent = await api('/api/chat/send', { text: prompt, files: [item.path] });
    if (sent.model) $('#chatModel').textContent = sent.model.name;
    toast('برای آشپز فرستادم؛ جوابش در گفت‌وگو می‌آید');
    setTab('chat');
    loadReceipts();
  } catch (e) {
    toast(e.message, { bad: true });
  } finally {
    receiptBusy = false;
    btn.disabled = false;
    btn.textContent = old;
  }
}

async function loadReceipts() {
  try {
    const res = await fetch('/api/receipts');
    const d = await res.json();
    const box = $('#receiptRecent');
    if (!box) return;
    box.innerHTML = (d.items || []).map((it) => `<a href="${it.url}" target="_blank" rel="noopener" title="${esc(it.name)}"><img src="${it.url}" loading="lazy" alt=""></a>`).join('');
  } catch {}
}

$('#receiptPick').addEventListener('click', () => $('#receiptFile').click());
$('#receiptFile').addEventListener('change', (ev) => {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (file) handleReceiptFile(file);
});
$('#receiptDrop').addEventListener('dragover', (ev) => { ev.preventDefault(); $('#receiptDrop').classList.add('drag'); });
$('#receiptDrop').addEventListener('dragleave', () => $('#receiptDrop').classList.remove('drag'));
$('#receiptDrop').addEventListener('drop', (ev) => {
  ev.preventDefault();
  $('#receiptDrop').classList.remove('drag');
  const file = ev.dataTransfer.files && ev.dataTransfer.files[0];
  if (file) handleReceiptFile(file);
});
document.addEventListener('paste', (ev) => {
  if (activeTab !== 'expenses') return;
  const file = Array.from(ev.clipboardData?.files || []).find((f) => f.type.startsWith('image/'));
  if (file) { ev.preventDefault(); handleReceiptFile(file); }
});
loadReceipts();

// ------------------------------------------------------------------ recipes

const RECIPE_CATS = ['مجموعه‌ها', 'ایرانی', 'ایتالیایی', 'فرنگی', 'فست‌فود', 'آسیایی', 'دریایی', 'صبحانه', 'پیش‌غذا', 'سالاد', 'سوپ', 'دسر و شیرینی', 'نان', 'نوشیدنی'];
const TIME_FILTERS = [
  { key: 'all', label: 'همهٔ زمان‌ها' },
  { key: '15', label: '≤ ۱۵ دقیقه' },
  { key: '30', label: '≤ ۳۰ دقیقه' },
  { key: '60', label: '≤ ۱ ساعت' },
  { key: 'long', label: 'بیشتر از ۱ ساعت' },
];
const TIME_GROUPS = [
  { key: 'under15', label: 'تا ۱۵ دقیقه', hint: 'فوری', test: (t) => t != null && t <= 15 },
  { key: '15-30', label: '۱۵ تا ۳۰ دقیقه', hint: 'سریع', test: (t) => t != null && t > 15 && t <= 30 },
  { key: '30-60', label: '۳۰ تا ۶۰ دقیقه', hint: 'یک‌ساعته', test: (t) => t != null && t > 30 && t <= 60 },
  { key: '1-2h', label: '۱ تا ۲ ساعت', hint: 'با حوصله', test: (t) => t != null && t > 60 && t <= 120 },
  { key: '2h+', label: 'بیش از ۲ ساعت', hint: 'پروژهٔ آشپزی', test: (t) => t != null && t > 120 },
  { key: 'unknown', label: 'زمان نامشخص', hint: '', test: (t) => t == null },
];
let recipeCat = 'همه';
let recipeTime = 'all';
let recipeFavOnly = localStorage.getItem('kitchen-recipe-fav') === '1';
let recipeSort = localStorage.getItem('kitchen-recipe-sort') || 'default';
let recipeGroup = localStorage.getItem('kitchen-recipe-group') || 'time';

function normFa(s) {
  return String(s || '').toLowerCase()
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\u200e]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function timeLabel(min) {
  if (min == null || Number.isNaN(min)) return '—';
  if (min < 60) return `${faInt(min)} دقیقه`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${faInt(h)} ساعت و ${faInt(m)} دقیقه` : `${faInt(h)} ساعت`;
}

function timeMatch(r) {
  if (recipeTime === 'all') return true;
  if (r.time == null) return false;
  if (recipeTime === '15') return r.time <= 15;
  if (recipeTime === '30') return r.time <= 30;
  if (recipeTime === '60') return r.time <= 60;
  return r.time > 60;
}

function sortRecipes(list) {
  return list.slice().sort((a, b) => {
    // Favorites are pinned to the top of every group, whatever the sort is.
    if (!!a.favorite !== !!b.favorite) return a.favorite ? -1 : 1;
    if (recipeSort === 'name') return a.name.localeCompare(b.name, 'fa');
    if (recipeSort === 'new') return b.mtime - a.mtime;
    return (a.time ?? 9999) - (b.time ?? 9999) || a.name.localeCompare(b.name, 'fa');
  });
}

function matchesQuery(r, q) {
  if (!q) return true;
  const hay = normFa(`${r.name} ${r.category} ${r.summary || ''} ${(r.tags || []).join(' ')}`);
  return hay.includes(q);
}

function recipeCard(r) {
  const img = r.image
    ? `<img src="${esc(r.image)}" alt="" loading="lazy" decoding="async" onerror="this.closest('.recipe-thumb').classList.add('no-image'); this.remove()">`
    : '';
  const tags = (r.tags || []).filter((t) => t !== r.category).slice(0, 2);
  return `<article class="recipe-card ${r.favorite ? 'is-fav' : ''}" data-recipe="${esc(r.id)}" data-cat="${esc(r.category)}" tabindex="0">
    <div class="recipe-thumb ${r.image ? '' : 'no-image'}">
      ${img}
      <div class="recipe-thumb-shade"></div>
      <span class="recipe-time">⏱ ${timeLabel(r.time)}</span>
      <button class="fav-star ${r.favorite ? 'on' : ''}" data-fav="${esc(r.id)}" type="button"
        title="${r.favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}"
        aria-label="${r.favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}">★</button>
      <span class="recipe-cat">${esc(r.category)}</span>
    </div>
    <div class="recipe-card-body">
      <h3>${esc(r.name)}</h3>
      <div class="recipe-card-meta">
        ${r.servings ? `<span class="meta-item">👥 ${faInt(r.servings)} نفر</span>` : ''}
        ${tags.map((t) => `<span class="mini-tag">${esc(t)}</span>`).join('')}
      </div>
    </div>
  </article>`;
}

function collectionCard(r) {
  const quick = /سریع/.test(r.name);
  const count = r.itemCount != null && r.itemCount > 0
    ? r.itemCount
    : quick
      ? state.recipes.filter((x) => x.kind !== 'collection' && x.time != null && x.time <= 25).length
      : state.recipes.filter((x) => x.kind !== 'collection').length;
  const label = quick ? `${faInt(count)} دستور سریع` : `${faInt(count)} دستور`;
  return `<article class="collection-card ${r.favorite ? 'is-fav' : ''}" data-recipe="${esc(r.id)}" tabindex="0">
    <div class="collection-mark" aria-hidden="true">${quick ? '⚡' : '📚'}</div>
    <div class="collection-copy">
      <div class="collection-kicker">مجموعهٔ من</div>
      <h3>${esc(r.name)}</h3>
      <p>${esc(r.summary || 'دستورهای دست‌چین‌شده.')}</p>
    </div>
    <div class="collection-side">
      <span class="collection-count">${label}</span>
      <button class="fav-star ${r.favorite ? 'on' : ''}" data-fav="${esc(r.id)}" type="button"
        title="${r.favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}"
        aria-label="${r.favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}">★</button>
    </div>
  </article>`;
}

function renderRecipeChips() {
  const recipes = state.recipes.filter((r) => r.kind !== 'collection');
  const collections = state.recipes.filter((r) => r.kind === 'collection');
  const counts = {};
  for (const r of recipes) counts[r.category] = (counts[r.category] || 0) + 1;
  const cats = ['همه', ...RECIPE_CATS.filter((c) => c !== 'مجموعه‌ها' && counts[c]), ...Object.keys(counts).filter((c) => !RECIPE_CATS.includes(c))];
  if (collections.length) cats.splice(1, 0, 'مجموعه‌ها');
  $('#recipeCats').innerHTML = cats.map((c) => {
    const n = c === 'همه' ? recipes.length : c === 'مجموعه‌ها' ? collections.length : counts[c];
    return `<button type="button" class="chip ${recipeCat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)} <span>${faInt(n)}</span></button>`;
  }).join('');
  $('#recipeCats').querySelectorAll('[data-cat]').forEach((b) => {
    b.onclick = () => { recipeCat = b.dataset.cat; renderRecipes(); };
  });

  $('#recipeTimes').innerHTML = TIME_FILTERS.map((t) => `<button type="button" class="chip ${recipeTime === t.key ? 'on' : ''}" data-time="${t.key}">${t.label}</button>`).join('');
  $('#recipeTimes').querySelectorAll('[data-time]').forEach((b) => {
    b.onclick = () => { recipeTime = b.dataset.time; renderRecipes(); };
  });
}

function renderFeatured(collections) {
  if (!collections.length) {
    $('#recipeFeatured').innerHTML = '';
    return;
  }
  $('#recipeFeatured').innerHTML = `
    <div class="featured-head"><span>مجموعه‌های من</span><span class="featured-line"></span></div>
    <div class="collection-grid ${collections.length === 1 ? 'single' : ''}">${collections.map(collectionCard).join('')}</div>`;
}

function groupSection(label, items, hint = '') {
  return `<section class="recipe-group">
    <div class="recipe-group-head">
      <h3>${esc(label)}</h3>
      ${hint ? `<span class="group-hint">${esc(hint)}</span>` : ''}
      <span class="badge">${faInt(items.length)}</span>
      <span class="recipe-group-line"></span>
    </div>
    <div class="recipe-grid">${items.map(recipeCard).join('')}</div>
  </section>`;
}

function renderRecipes() {
  if (!state || !state.recipes) return;
  renderRecipeChips();
  const q = normFa($('#recipeSearch').value || '');
  const isCollectionView = recipeCat === 'مجموعه‌ها';
  const allCollections = state.recipes.filter((r) => r.kind === 'collection');
  const featuredCollections = allCollections.filter((r) => r.featured !== false);
  const collections = featuredCollections.filter((r) => (!recipeFavOnly || r.favorite) && matchesQuery(r, q));
  renderFeatured(isCollectionView ? allCollections.filter((r) => matchesQuery(r, q)) : collections);

  if (isCollectionView) {
    $('#recipeCount').textContent = `${faInt(allCollections.length)} مجموعه`;
    $('#recipeGrid').innerHTML = '';
    return;
  }

  const list = state.recipes.filter((r) => {
    if (r.kind === 'collection') return false;
    if (recipeFavOnly && !r.favorite) return false;
    if (recipeCat !== 'همه' && r.category !== recipeCat) return false;
    if (!timeMatch(r)) return false;
    if (!matchesQuery(r, q)) return false;
    return true;
  });

  const favCount = state.recipes.filter((r) => r.kind !== 'collection' && r.favorite).length;
  $('#recipeCount').textContent = `${faInt(list.length)} دستور · ${faInt(favCount)} علاقه‌مندی`;

  if (!list.length) {
    $('#recipeGrid').innerHTML = `<div class="card empty-state">
      <div class="empty-mark">🍽</div>
      <b>چیزی پیدا نشد</b>
      <button class="btn ghost" id="recipeReset" type="button" style="margin-top:10px">پاک کردن فیلترها</button>
    </div>`;
    const reset = $('#recipeReset');
    if (reset) reset.onclick = resetRecipeFilters;
    return;
  }

  let groups = [];
  if (recipeGroup === 'cat') {
    const by = {};
    for (const r of list) (by[r.category] = by[r.category] || []).push(r);
    const order = [...RECIPE_CATS.filter((c) => c !== 'مجموعه‌ها' && by[c]), ...Object.keys(by).filter((c) => !RECIPE_CATS.includes(c))];
    groups = order.map((c) => [c, sortRecipes(by[c]), '']);
  } else {
    for (const g of TIME_GROUPS) {
      const items = list.filter((r) => g.test(r.time));
      if (items.length) groups.push([g.label, sortRecipes(items), g.hint]);
    }
  }

  $('#recipeGrid').innerHTML = groups.map(([label, items, hint]) => groupSection(label, items, hint)).join('');
}

function resetRecipeFilters() {
  recipeCat = 'همه';
  recipeTime = 'all';
  recipeFavOnly = false;
  recipeSort = 'default';
  recipeGroup = 'time';
  $('#recipeSearch').value = '';
  $('#recipeSort').value = 'default';
  localStorage.setItem('kitchen-recipe-fav', '0');
  localStorage.setItem('kitchen-recipe-sort', 'default');
  localStorage.setItem('kitchen-recipe-group', 'time');
  $('#recipeFavOnly').classList.remove('on');
  syncGroupToggle();
  renderRecipes();
}

function syncGroupToggle() {
  $$('#recipeGroupToggle [data-group]').forEach((b) => b.classList.toggle('on', b.dataset.group === recipeGroup));
}

async function toggleFavorite(id) {
  const item = state.recipes.find((r) => r.id === id);
  if (!item) return;
  const next = !item.favorite;
  item.favorite = next;
  renderRecipes();
  if (currentRecipe === id) syncRecipeFav();
  try {
    await api('/api/op', { op: 'recipe.favorite', name: id, favorite: next });
    toast(next ? 'به علاقه‌مندی‌ها اضافه شد' : 'از علاقه‌مندی‌ها برداشته شد');
  } catch (e) {
    item.favorite = !next;
    renderRecipes();
    if (currentRecipe === id) syncRecipeFav();
    toast(e.message, { bad: true });
  }
}

function syncRecipeFav() {
  const item = state.recipes.find((r) => r.id === currentRecipe);
  const btn = $('#recipeFavBtn');
  if (!item) return;
  btn.classList.toggle('on', !!item.favorite);
  btn.title = item.favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها';
}

async function openRecipe(id) {
  const item = state.recipes.find((r) => r.id === id)
    || state.recipes.find((r) => r.id.split('/').pop() === id)
    || state.recipes.find((r) => r.name === id);
  if (!item) return;
  id = item.id;
  currentRecipe = id;
  currentRecipeData = item;
  $('#recipeSheetTitle').textContent = item.name;
  $('#recipeSheetMeta').innerHTML = [
    item.category ? `<span class="chip static">${esc(item.category)}</span>` : '',
    item.kind !== 'collection' && item.time != null ? `<span class="chip static">⏱ ${timeLabel(item.time)}</span>` : '',
    item.kind !== 'collection' && item.servings ? `<span class="chip static">👥 ${faInt(item.servings)} نفر</span>` : '',
    item.source ? `<a class="chip static" href="${esc(item.source)}" target="_blank" rel="noreferrer">منبع ↗</a>` : '',
  ].join('');
  syncRecipeFav();
  const view = $('#recipeView');
  view.innerHTML = '<div class="recipe-loading"><span></span><span></span><span></span></div>';
  $('#recipeModal').hidden = false;
  const sheet = $('.recipe-sheet');
  if (sheet) sheet.scrollTop = 0;
  try {
    const { html } = await api('/api/recipe?name=' + encodeURIComponent(id));
    if (currentRecipe !== id) return;
    view.innerHTML = html;
    view.dataset.loaded = '1';
  } catch (e) {
    view.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
}

function closeRecipe() {
  $('#recipeModal').hidden = true;
  currentRecipe = '';
  currentRecipeData = null;
}

$('#recipeSearch').addEventListener('input', renderRecipes);
$('#recipeSort').addEventListener('change', (ev) => {
  recipeSort = ev.target.value;
  localStorage.setItem('kitchen-recipe-sort', recipeSort);
  renderRecipes();
});
$('#recipeSort').value = recipeSort;
syncGroupToggle();
$('#recipeFavOnly').classList.toggle('on', recipeFavOnly);
$('#recipeFavOnly').addEventListener('click', () => {
  recipeFavOnly = !recipeFavOnly;
  localStorage.setItem('kitchen-recipe-fav', recipeFavOnly ? '1' : '0');
  $('#recipeFavOnly').classList.toggle('on', recipeFavOnly);
  renderRecipes();
});
$$('#recipeGroupToggle [data-group]').forEach((b) => {
  b.addEventListener('click', () => {
    recipeGroup = b.dataset.group;
    localStorage.setItem('kitchen-recipe-group', recipeGroup);
    syncGroupToggle();
    renderRecipes();
  });
});
$('#recipeClose').addEventListener('click', closeRecipe);
$('#recipeModal').addEventListener('click', (ev) => { if (ev.target.id === 'recipeModal') closeRecipe(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('#recipeModal').hidden) closeRecipe(); });

$('#recipeGrid').addEventListener('click', (ev) => {
  const fav = ev.target.closest('[data-fav]');
  if (fav) { ev.stopPropagation(); toggleFavorite(fav.dataset.fav); return; }
  const card = ev.target.closest('[data-recipe]');
  if (card) openRecipe(card.dataset.recipe);
});
$('#recipeGrid').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const card = ev.target.closest('[data-recipe]');
  if (card) { ev.preventDefault(); openRecipe(card.dataset.recipe); }
});
$('#recipeFeatured').addEventListener('click', (ev) => {
  const fav = ev.target.closest('[data-fav]');
  if (fav) { ev.stopPropagation(); toggleFavorite(fav.dataset.fav); return; }
  const card = ev.target.closest('[data-recipe]');
  if (card) openRecipe(card.dataset.recipe);
});
$('#recipeFeatured').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const card = ev.target.closest('[data-recipe]');
  if (card) { ev.preventDefault(); openRecipe(card.dataset.recipe); }
});
$('#recipeFavBtn').addEventListener('click', () => { if (currentRecipe) toggleFavorite(currentRecipe); });

$('#askBtn').addEventListener('click', () => {
  setTab('chat');
  setTimeout(() => $('#chatInput').focus(), 50);
});

$('#printBtn').addEventListener('click', () => window.print());

// Wiki links inside recipe bodies and collection cards open the linked recipe.
function recipeViewWikilink(ev) {
  const link = ev.target.closest('[data-wikilink]');
  if (!link) return;
  ev.preventDefault();
  const target = link.dataset.wikilink || '';
  const found = state.recipes.find((r) => r.id === target)
    || state.recipes.find((r) => r.id.split('/').pop() === target)
    || state.recipes.find((r) => r.name === target)
    || state.recipes.find((r) => r.name === target.split('/').pop());
  if (!found) { toast('دستور پیدا نشد: ' + target, { bad: true }); return; }
  openRecipe(found.id);
}
$('#recipeView').addEventListener('click', recipeViewWikilink);
$('#recipeView').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' || ev.key === ' ') recipeViewWikilink(ev);
});

$('#cookBtn').addEventListener('click', async () => {
  const item = currentRecipeData;
  if (!item) return;
  const d = await dialog({
    title: 'پختم — ' + item.name,
    fields: [{ name: 'note', label: 'یادداشت (اختیاری)', placeholder: 'مثلاً: نمک کم بود' }],
    okLabel: 'ثبت',
  });
  if (!d) return;
  try {
    await op({ op: 'log.add', text: 'پختم: ' + item.name + (d.note ? ' — ' + d.note : '') });
    toast('در دفتر ثبت شد');
  } catch (e) { toast(e.message, { bad: true }); }
});

// ------------------------------------------------------------------ chat

let chatItems = [];
let chatExpanded = new Set();
let chatBusy = false;
let chatPollTimer = null;
let chatFirstRender = true;
let lastUserText = '';
let busySince = 0;

function fmtTime(ms) {
  if (!ms) return '';
  try { return new Date(ms).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

function renderChat() {
  const box = $('#chatMessages');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  if (!chatItems.length) {
    box.innerHTML = `<div class="chat-empty"><strong>سلام 👋</strong>هر چیزی از آشپزخانه بپرس: شام، لیست خرید، هزینه، دستور.<br>می‌توانم همان‌جا داده‌ها را هم عوض کنم.</div>`;
  } else {
    box.innerHTML = chatItems.map((m) => {
      const isLong = (m.text || '').length > 1200;
      const collapsed = isLong && !chatExpanded.has(m.id);
      const body = m.role === 'assistant' && m.html
        ? `<div class="md msg-body ${collapsed ? 'collapsed' : ''}">${m.html}</div>`
        : `<div class="msg-body">${esc(m.text)}</div>`;
      return `<div class="msg ${m.role}">
        ${m.text || m.html ? body : (m.role === 'assistant' ? '<span class="typing"><i></i><i></i><i></i></span>' : '')}
        ${isLong ? `<button class="msg-more" data-more="${esc(m.id)}">${collapsed ? 'ادامهٔ پاسخ' : 'بستن'}</button>` : ''}
        ${m.role === 'assistant' && m.text ? `<div class="msg-tools-line"><button class="mini-btn" data-copy="${esc(m.id)}">کپی</button></div>` : ''}
        ${m.tools && m.tools.length ? `<div class="tools">${m.tools.slice(0, 6).map((t) => `<span class="tool ${t.status === 'running' ? 'running' : ''}">${esc(TOOL_FA[t.name] || t.name)}</span>`).join('')}${m.tools.length > 6 ? `<span class="tool">+${m.tools.length - 6}</span>` : ''}</div>` : ''}
        <time>${fmtTime(m.created)}</time>
      </div>`;
    }).join('');
  }
  if (nearBottom || chatFirstRender) box.scrollTop = box.scrollHeight;
  $('#chatStatus').textContent = chatBusy ? 'در حال کار…' : 'آماده';
  $('#stopBtn').style.display = chatBusy ? 'inline-block' : 'none';
  const stuck = chatBusy && busySince && Date.now() - busySince > 45000;
  $('#unstickBtn').style.display = stuck ? 'inline-block' : 'none';
  updateScrollBtn();
}

function updateScrollBtn() {
  const box = $('#chatMessages');
  const far = box.scrollHeight - box.scrollTop - box.clientHeight > 200;
  $('#chatScroll').classList.toggle('show', far);
}

$('#chatMessages').addEventListener('click', (ev) => {
  const more = ev.target.closest('[data-more]');
  if (more) {
    const id = more.dataset.more;
    if (chatExpanded.has(id)) chatExpanded.delete(id); else chatExpanded.add(id);
    renderChat();
    return;
  }
  const copy = ev.target.closest('[data-copy]');
  if (copy) {
    const m = chatItems.find((x) => x.id === copy.dataset.copy);
    if (m) navigator.clipboard.writeText(m.text).then(() => toast('کپی شد'));
  }
});

$('#chatMessages').addEventListener('scroll', updateScrollBtn);
$('#chatScroll').addEventListener('click', () => {
  const box = $('#chatMessages');
  box.scrollTop = box.scrollHeight;
});

async function chatLoad() {
  try {
    const data = await api('/api/chat/messages?limit=40');
    chatItems = data.items;
    if (data.model) $('#chatModel').textContent = data.model.name;
    if (data.busy && !chatBusy) busySince = Date.now();
    if (!data.busy) busySince = 0;
    chatBusy = data.busy;
    renderChat();
    if (chatFirstRender) {
      chatFirstRender = false;
      const box = $('#chatMessages');
      box.scrollTop = box.scrollHeight;
    }
  } catch (e) {
    $('#chatStatus').textContent = 'قطع — ' + String(e.message || 'خطای شبکه').slice(0, 160);
  }
}

function schedulePoll(ms = 1200) {
  clearTimeout(chatPollTimer);
  if (activeTab !== 'chat') return;
  chatPollTimer = setTimeout(async () => {
    await chatLoad();
    schedulePoll(chatBusy ? 900 : 5000);
  }, ms);
}

$('#chatForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  input.style.height = 'auto';
  lastUserText = text;
  chatExpanded.clear();
  chatItems.push({ id: 'local-' + Date.now(), role: 'user', text, tools: [], created: Date.now() });
  chatBusy = true;
  renderChat();
  try {
    const sent = await api('/api/chat/send', { text });
    if (sent.model) $('#chatModel').textContent = sent.model.name;
    await chatLoad();
    schedulePoll(700);
  } catch (e) {
    chatBusy = false;
    if (!input.value.trim()) input.value = lastUserText;
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 180) + 'px';
    renderChat();
    toast('ارسال نشد — ' + (e.message || 'خطای شبکه'), {
      bad: true,
      action: { label: 'تلاش دوباره', run: async () => { input.value = lastUserText; $('#chatForm').requestSubmit(); } },
    });
  }
});

$('#chatInput').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    $('#chatForm').requestSubmit();
  }
});

// ------------------------------------------------------------------ voice

let mediaRec = null;
let recChunks = [];
let recStream = null;
let recTimer = null;

function setMic(on, busy = false) {
  $('#micBtn').classList.toggle('rec', on);
  $('#micBtn').disabled = busy;
  $('#micBtn').textContent = busy ? '…' : on ? '⏺' : '🎙';
  $('#micBtn').title = on ? 'برای پایان، دوباره بزن' : 'با Whisper محلی بگو';
  $('#chatInput').placeholder = on ? 'در حال ضبط… برای پایان دوباره بزن' : 'بپرس… یا میکروفن را بزن';
}

async function transcribe(blob) {
  const res = await fetch('/api/voice', {
    method: 'POST',
    headers: { 'Content-Type': blob.type || 'audio/webm' },
    body: blob,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok || data.error) throw new Error(data.error || 'تبدیل صدا نشد');
  return String(data.text || '').trim();
}

$('#micBtn').addEventListener('click', async () => {
  const input = $('#chatInput');
  if (mediaRec) { mediaRec.stop(); return; }
  if (state && state.basic) { toast('در نسخهٔ پایه گفت‌وگوی صوتی غیرفعال است', { bad: true }); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    toast('این مرورگر ضبط صدا ندارد', { bad: true });
    return;
  }
  try {
    recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    toast('دسترسی میکروفن داده نشد', { bad: true });
    return;
  }
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '';
  const rec = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
  mediaRec = rec;
  recChunks = [];

  rec.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };

  rec.onstop = async () => {
    clearTimeout(recTimer);
    const type = rec.mimeType || 'audio/webm';
    const blob = new Blob(recChunks, { type });
    mediaRec = null;
    if (recStream) { recStream.getTracks().forEach((t) => t.stop()); recStream = null; }
    setMic(false);
    if (blob.size < 1200) { toast('خیلی کوتاه بود؛ دوباره بگو', { bad: true }); return; }
    setMic(false, true);
    try {
      const text = await transcribe(blob);
      if (!text) { toast('چیزی نشنیدم؛ دوباره بگو', { bad: true }); return; }
      input.value = (input.value.trim() + ' ' + text).trim();
      input.dispatchEvent(new Event('input'));
      input.focus();
      toast('متن آماده شد؛ اگر درست است بفرست');
    } catch (e) {
      toast(e.message, { bad: true });
    } finally {
      setMic(false);
    }
  };

  try {
    rec.start();
    setMic(true);
    recTimer = setTimeout(() => { if (mediaRec) mediaRec.stop(); }, 120000);
  } catch (e) {
    toast('ضبط شروع نشد', { bad: true });
    setMic(false);
  }
});

$('#chatInput').addEventListener('input', (ev) => {
  ev.target.style.height = 'auto';
  ev.target.style.height = Math.min(ev.target.scrollHeight, 180) + 'px';
});

$('#unstickBtn').addEventListener('click', async () => {
  try {
    await api('/api/chat/unstick', {});
    toast('پیام‌های گیرکرده آزاد شدند');
    busySince = 0;
    await chatLoad();
    schedulePoll(700);
  } catch (e) { toast(e.message, { bad: true }); }
});

$('#stopBtn').addEventListener('click', async () => {
  try { await api('/api/chat/interrupt', {}); toast('متوقف شد'); } catch (e) { toast(e.message, { bad: true }); }
  chatBusy = false;
  chatLoad();
});

async function loadSessions() {
  try {
    const data = await api('/api/chat/sessions');
    const sel = $('#sessionSelect');
    sel.innerHTML = data.items.map((s) => `<option value="${esc(s.id)}" ${s.id === data.current ? 'selected' : ''}>${esc(s.title)}</option>`).join('');
  } catch (e) {
    $('#sessionSelect').innerHTML = '<option>سرور opencode در دسترس نیست</option>';
  }
}

$('#sessionSelect').addEventListener('change', async (ev) => {
  try {
    await api('/api/chat/session', { id: ev.target.value });
    chatItems = [];
    chatFirstRender = true;
    await chatLoad();
  } catch (e) { toast(e.message, { bad: true }); }
});

$('#newChatBtn').addEventListener('click', async () => {
  try {
    await api('/api/chat/new', {});
    chatItems = [];
    chatBusy = false;
    chatFirstRender = true;
    await loadSessions();
    await chatLoad();
    toast('گفت‌وگوی تازه ساخته شد');
  } catch (e) { toast(e.message, { bad: true }); }
});

// ------------------------------------------------------------------ boot

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.update().catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) location.reload();
    });
  }).catch(() => {});
}

(async function boot() {
  await loadState();
  const params = new URLSearchParams(location.search);
  const wantTab = params.get('tab');
  if (wantTab && $$('.tab').some((t) => t.dataset.tab === wantTab)) setTab(wantTab);
  const wantRecipe = params.get('recipe');
  if (wantRecipe) {
    setTab('recipes');
    openRecipe(wantRecipe);
  }
  if (state && !state.basic) {
    await loadSessions();
    await chatLoad();
    schedulePoll(4000);
  }
})();
