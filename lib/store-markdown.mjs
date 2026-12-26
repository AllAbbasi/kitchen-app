// Data layer for the kitchen vault. Every mutation is line-based and verified against
// the current file, so hand edits made by the user are never silently overwritten.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { todayISO, toFaDigits, toLatinDigits, daysBetween, parseDate, monthTitleFa } from './date.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);

export function loadConfig() {
  const raw = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'config.json'), 'utf8'));
  return raw;
}

export function vaultPaths() {
  const cfg = loadConfig();
  const base = path.join(cfg.vault, 'Household');
  return {
    cfg,
    base,
    shopping: path.join(base, 'Shopping.md'),
    inventory: path.join(base, 'Inventory.md'),
    depleted: path.join(base, 'Depleted.md'),
    expenses: path.join(base, 'Expenses.md'),
    log: path.join(base, 'Log.md'),
    kitchen: path.join(base, 'Kitchen.md'),
    recipes: path.join(base, 'Recipes'),
  };
}

// ---------------------------------------------------------------- file io

function backupDir() {
  const dir = path.join(HERE, '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function backup(file) {
  if (!fs.existsSync(file)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = path.basename(file, '.md');
  fs.copyFileSync(file, path.join(backupDir(), `${name}-${stamp}.md`));
  const files = fs.readdirSync(backupDir()).filter((f) => f.startsWith(name + '-')).sort();
  for (const old of files.slice(0, Math.max(0, files.length - 25))) {
    fs.unlinkSync(path.join(backupDir(), old));
  }
}

function readLines(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n');
}

function writeLines(file, lines) {
  backup(file);
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, lines.join('\n'), 'utf8');
  fs.renameSync(tmp, file);
}

export function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

// ---------------------------------------------------------------- shopping

const ITEM_RE = /^- \[( |x|X)\] (.+?)\s*$/;
const GROUP_RE = /^([^\-#>*|].{1,44}):\s*$/;

function nextMeaningful(lines, i) {
  for (let j = i + 1; j < lines.length; j += 1) {
    if (lines[j].trim() !== '') return lines[j];
  }
  return '';
}

export function parseShopping() {
  const { shopping } = vaultPaths();
  const lines = readLines(shopping);
  const sections = [];
  let section = null;
  let group = null;
  lines.forEach((line, i) => {
    if (/^##\s+/.test(line)) {
      section = { title: line.replace(/^##\s+/, '').trim(), line: i, groups: [], items: [] };
      sections.push(section);
      group = null;
      return;
    }
    if (!section) return;
    if (/^###\s+/.test(line)) {
      group = { title: line.replace(/^###\s+/, '').trim(), line: i, items: [] };
      section.groups.push(group);
      return;
    }
    const g = line.match(GROUP_RE);
    if (g && !line.includes('::') && /^- \[/.test(nextMeaningful(lines, i).trim())) {
      group = { title: g[1].trim(), line: i, items: [] };
      section.groups.push(group);
      return;
    }
    const m = line.match(ITEM_RE);
    if (m) {
      const item = { text: m[2].trim(), done: m[1].toLowerCase() === 'x', line: i };
      (group ? group.items : section.items).push(item);
    }
  });
  return { lines, sections };
}

function allShoppingItems(parsed) {
  const out = [];
  for (const s of parsed.sections) {
    for (const it of s.items) out.push({ ...it, section: s.title, group: null });
    for (const g of s.groups) for (const it of g.items) out.push({ ...it, section: s.title, group: g.title });
  }
  return out;
}

/** Pull [یادداشت:: ...] and [لینک:: ...] out of a shopping line for display. */
function splitShop(text) {
  const props = {};
  const label = String(text || '').replace(/\[(یادداشت|لینک)::\s*([^\]]*)\]/g, (m, k, v) => {
    props[k] = String(v).trim();
    return '';
  }).replace(/\s*[—–-]\s*$/, '').replace(/\s+/g, ' ').trim();
  return { label, note: props['یادداشت'] || '', link: props['لینک'] || '' };
}

function shopLine(text, { note = '', link = '' } = {}) {
  const { label } = splitShop(text);
  const props = [];
  if (note) props.push(`[یادداشت:: ${note}]`);
  if (link) props.push(`[لینک:: ${link}]`);
  return `${label}${props.length ? ' ' + props.join(' ') : ''}`;
}

function findUnique(list, text) {
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  let hits = list.filter((it) => norm(it.text) === norm(text));
  if (hits.length === 0) {
    hits = list.filter((it) => norm(splitShop(it.text).label) === norm(text));
  }
  if (hits.length === 0) throw new Error(`قلم پیدا نشد: ${text}`);
  if (hits.length > 1) throw new Error(`چند قلم با این نام هست: ${text}`);
  return hits[0];
}

export function shoppingAdd(text, { section = 'الان — سفر بعدی', group = null, note = '', link = '' } = {}) {
  const { shopping } = vaultPaths();
  const parsed = parseShopping();
  const lines = parsed.lines;
  const target = parsed.sections.find((s) => s.title.startsWith(section));
  if (!target) throw new Error(`بخش پیدا نشد: ${section}`);
  let anchor;
  if (group) {
    const g = target.groups.find((x) => x.title === group);
    if (!g) throw new Error(`گروه پیدا نشد: ${group}`);
    anchor = g.items.length ? g.items[g.items.length - 1].line : g.line;
  } else {
    anchor = target.items.length ? target.items[target.items.length - 1].line : target.line;
  }
  lines.splice(anchor + 1, 0, `- [ ] ${shopLine(text, { note, link })}`);
  writeLines(shopping, lines);
}

/** Set or clear the note/link on an existing shopping item. */
export function shoppingNote(text, { note = '', link = '' } = {}) {
  const { shopping } = vaultPaths();
  const parsed = parseShopping();
  const item = findUnique(allShoppingItems(parsed), text);
  const next = shopLine(item.text, { note: String(note || '').trim(), link: String(link || '').trim() });
  parsed.lines[item.line] = `- [${item.done ? 'x' : ' '}] ${next}`;
  writeLines(shopping, parsed.lines);
  return next;
}

export function shoppingToggle(text) {
  const { shopping } = vaultPaths();
  const parsed = parseShopping();
  const item = findUnique(allShoppingItems(parsed), text);
  parsed.lines[item.line] = item.done ? `- [ ] ${item.text}` : `- [x] ${item.text}`;
  writeLines(shopping, parsed.lines);
  return !item.done;
}

export function shoppingRemove(text) {
  const { shopping } = vaultPaths();
  const parsed = parseShopping();
  const item = findUnique(allShoppingItems(parsed), text);
  parsed.lines.splice(item.line, 1);
  writeLines(shopping, parsed.lines);
}

/** Tick an item and move it under the "خریده شد" section for today. */
export function shoppingPurchase(text, groupName = null) {
  const { shopping } = vaultPaths();
  const parsed = parseShopping();
  const item = findUnique(allShoppingItems(parsed), text);
  const group = groupName || item.group || null;
  const shown = splitShop(item.text).label;
  parsed.lines.splice(item.line, 1);

  const today = todayISO();
  const heading = `## خریده شد — ${today}`;
  let idx = parsed.lines.findIndex((l) => l.startsWith('## خریده شد — ') && l.includes(today));

  if (idx === -1) {
    // insert a fresh purchased block at the very end
    while (parsed.lines.length && parsed.lines[parsed.lines.length - 1].trim() === '') parsed.lines.pop();
    parsed.lines.push('', heading, '');
    idx = parsed.lines.length - 1;
    const flatName = group ? group.replace(/^از\s+/, '') : null;
    if (flatName) {
      parsed.lines.push(`### ${flatName}`, `- [x] ${shown}`);
    } else {
      parsed.lines.push(`- [x] ${shown}`);
    }
    parsed.lines.push('');
    writeLines(shopping, parsed.lines);
    try { depletedBought(baseItemName(shown)); } catch {}
    return;
  }

  // find end of this purchased section
  let end = parsed.lines.length;
  for (let i = idx + 1; i < parsed.lines.length; i += 1) {
    if (/^##\s+/.test(parsed.lines[i])) { end = i; break; }
  }

  if (group) {
    const flat = group.replace(/^از\s+/, '');
    const gIdx = parsed.lines.findIndex((l, i) => i > idx && i < end && /^###\s+/.test(l) && l.replace(/^###\s+/, '').trim() === flat);
    if (gIdx !== -1) {
      let insertAt = gIdx + 1;
      for (let i = gIdx + 1; i < end; i += 1) {
        if (/^###\s+/.test(parsed.lines[i])) break;
        if (ITEM_RE.test(parsed.lines[i])) insertAt = i + 1;
      }
      parsed.lines.splice(insertAt, 0, `- [x] ${shown}`);
    } else {
      parsed.lines.splice(end, 0, `### ${flat}`, `- [x] ${shown}`, '');
    }
  } else {
    let insertAt = idx + 1;
    for (let i = idx + 1; i < end; i += 1) if (ITEM_RE.test(parsed.lines[i])) insertAt = i + 1;
    parsed.lines.splice(insertAt, 0, `- [x] ${shown}`);
  }
  writeLines(shopping, parsed.lines);
  try { depletedBought(baseItemName(shown)); } catch {}
}

export function shoppingView() {
  const parsed = parseShopping();
  return parsed.sections
    .filter((s) => !s.title.startsWith('خریده شد'))
    .map((s) => ({
      title: s.title,
      items: s.items.map((i) => ({ text: i.text, done: i.done, ...splitShop(i.text) })),
      groups: s.groups.map((g) => ({ title: g.title, items: g.items.map((i) => ({ text: i.text, done: i.done, ...splitShop(i.text) })) })),
    }));
}

export function purchasedView() {
  return parseShopping().sections
    .filter((s) => s.title.startsWith('خریده شد'))
    .map((s) => ({
      title: s.title,
      items: s.items.map((i) => i.text),
      groups: s.groups.map((g) => ({ title: g.title, items: g.items.map((i) => i.text) })),
    }));
}

// ---------------------------------------------------------------- depleted

const DEPLETED_HEAD = `# تمام‌شده‌ها

> [!info] هر قلمی که از موجودی حذف می‌شود اینجا می‌ماند تا وقت خرید یادت بماند.

## منتظر خرید

## خرید شد
`;

const depNorm = (s) => String(s || '').replace(/[\u200c\u2066-\u2069\s]/g, '').trim();
const baseItemName = (text) => String(text || '').split(/\s+—\s+/)[0].trim();

export function parseDepleted() {
  const { depleted } = vaultPaths();
  if (!fs.existsSync(depleted)) {
    return { lines: [], active: [], bought: [], activeHeading: -1, boughtHeading: -1, exists: false };
  }
  const lines = readLines(depleted);
  let section = '';
  let activeHeading = -1;
  let boughtHeading = -1;
  const active = [];
  const bought = [];
  lines.forEach((line, i) => {
    if (/^##\s+/.test(line)) {
      section = line.replace(/^##\s+/, '').trim();
      if (section.includes('خرید شد')) boughtHeading = i;
      else if (section.includes('منتظر')) activeHeading = i;
      return;
    }
    if (!line.startsWith('- ')) return;
    const body = line.slice(2).trim();
    const parts = body.split(/\s+—\s+/);
    const name = parts[0].trim();
    if (!name) return;
    const props = parseProps(parts.slice(1).join(' — '));
    const item = { name, props, line: i };
    if (section.includes('خرید شد')) bought.push(item);
    else active.push(item);
  });
  return { lines, active, bought, activeHeading, boughtHeading, exists: true };
}

/** Remember an item that left the inventory. Dedupes active entries by name. */
export function depletedAdd(name, { qty = '', why = 'تمام شد', date = todayISO() } = {}) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('نام قلم خالی است');
  const { depleted } = vaultPaths();
  if (!fs.existsSync(depleted)) fs.writeFileSync(depleted, DEPLETED_HEAD, 'utf8');
  const parsed = parseDepleted();
  if (parsed.active.some((it) => depNorm(it.name) === depNorm(clean))) return false;

  const lines = parsed.lines;
  let ah = parsed.activeHeading;
  let bh = parsed.boughtHeading;
  if (ah === -1) {
    const at = bh === -1 ? lines.length : bh;
    lines.splice(at, 0, '## منتظر خرید', '');
    ah = at;
    if (bh !== -1) bh += 2;
  }
  if (bh === -1) {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', '## خرید شد', '');
    bh = lines.length - 1;
  }
  let insertAt = ah + 1;
  for (let i = ah + 1; i < bh; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    if (lines[i].startsWith('- ')) insertAt = i + 1;
  }
  const props = [];
  if (qty) props.push(`[مقدار:: ${qty}]`);
  props.push(`[تاریخ:: ${date}]`, `[دلیل:: ${why}]`);
  lines.splice(insertAt, 0, `- ${clean} — ${props.join(' ')}`);
  writeLines(depleted, lines);
  return true;
}

/** Move an active depleted item to the "bought" archive. */
export function depletedBought(name) {
  const { depleted } = vaultPaths();
  if (!fs.existsSync(depleted)) return false;
  const parsed = parseDepleted();
  const item = parsed.active.find((it) => depNorm(it.name) === depNorm(name));
  if (!item) return false;
  const lines = parsed.lines;
  lines.splice(item.line, 1);

  let bh = lines.findIndex((l) => /^##\s+/.test(l) && l.includes('خرید شد'));
  if (bh === -1) {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', '## خرید شد', '');
    bh = lines.length - 1;
  }
  let insertAt = bh + 1;
  for (let i = bh + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    if (lines[i].startsWith('- ')) insertAt = i + 1;
  }
  const props = { ...item.props, 'خرید': todayISO() };
  const propStr = Object.entries(props).map(([k, v]) => `[${k}:: ${v}]`).join(' ');
  lines.splice(insertAt, 0, `- ${item.name} — ${propStr}`);
  writeLines(depleted, lines);
  return true;
}

export function depletedRemove(name) {
  const { depleted } = vaultPaths();
  if (!fs.existsSync(depleted)) return false;
  const parsed = parseDepleted();
  const item = parsed.active.find((it) => depNorm(it.name) === depNorm(name))
    || parsed.bought.find((it) => depNorm(it.name) === depNorm(name));
  if (!item) return false;
  parsed.lines.splice(item.line, 1);
  writeLines(depleted, parsed.lines);
  return true;
}

export function depletedView() {
  const parsed = parseDepleted();
  return {
    active: parsed.active.map(({ name, props }) => ({ name, props })),
    bought: parsed.bought.map(({ name, props }) => ({ name, props })),
  };
}

// ---------------------------------------------------------------- inventory

function parseProps(rest) {
  const props = {};
  const re = /\[([^\]:]+)::\s*([^\]]*)\]/g;
  let m;
  while ((m = re.exec(rest))) props[m[1].trim()] = m[2].trim();
  return props;
}

export function parseInventory() {
  const { inventory } = vaultPaths();
  const lines = readLines(inventory);
  const sections = [];
  let section = null;
  lines.forEach((line, i) => {
    if (/^##\s+/.test(line)) {
      section = { title: line.replace(/^##\s+/, '').trim(), line: i, items: [] };
      sections.push(section);
      return;
    }
    if (!section) return;
    if (!line.startsWith('- ')) return;
    const body = line.slice(2).trim();
    const parts = body.split(/\s+—\s+/);
    const name = parts[0].trim();
    const rest = parts.slice(1).join(' — ');
    section.items.push({ name, props: parseProps(rest), line: i, raw: line });
  });
  return { lines, sections };
}

function allInventoryItems(parsed) {
  const out = [];
  for (const s of parsed.sections) for (const it of s.items) out.push({ ...it, section: s.title });
  return out;
}

export function inventoryAdd(name, { section = 'سایر', props = {} } = {}) {
  const { inventory } = vaultPaths();
  const parsed = parseInventory();
  const propsStr = Object.entries(props)
    .filter(([, v]) => v)
    .map(([k, v]) => `[${k}:: ${v}]`)
    .join(' ');
  const line = propsStr ? `- ${name} — ${propsStr}` : `- ${name}`;
  let target = parsed.sections.find((s) => s.title === section || s.title.startsWith(section));
  if (!target) {
    const lines = parsed.lines;
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', `## ${section}`, line, '');
    writeLines(inventory, lines);
    try { depletedBought(name); } catch {}
    return;
  }
  const anchor = target.items.length ? target.items[target.items.length - 1].line : target.line;
  parsed.lines.splice(anchor + 1, 0, line);
  writeLines(inventory, parsed.lines);
  try { depletedBought(name); } catch {}
}

export function inventoryRemove(name) {
  const { inventory } = vaultPaths();
  const parsed = parseInventory();
  const item = findUniqueBy(allInventoryItems(parsed), 'name', name);
  const qty = item.props['مقدار'] || '';
  parsed.lines.splice(item.line, 1);
  writeLines(inventory, parsed.lines);
  try {
    depletedAdd(item.name, { qty, why: 'تمام شد' });
  } catch (e) {
    console.error('depleted log failed:', e.message);
  }
}

export function inventorySet(name, prop, value) {
  const { inventory } = vaultPaths();
  const parsed = parseInventory();
  const item = findUniqueBy(allInventoryItems(parsed), 'name', name);
  const props = { ...item.props, [prop]: value };
  if (!value) delete props[prop];
  const propsStr = Object.entries(props).map(([k, v]) => `[${k}:: ${v}]`).join(' ');
  parsed.lines[item.line] = propsStr ? `- ${item.name} — ${propsStr}` : `- ${item.name}`;
  writeLines(inventory, parsed.lines);
}

function findUniqueBy(list, key, value) {
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  const hits = list.filter((it) => norm(it[key]) === norm(value));
  if (hits.length === 0) throw new Error(`قلم پیدا نشد: ${value}`);
  if (hits.length > 1) throw new Error(`چند قلم با این نام هست: ${value}`);
  return hits[0];
}

export function inventoryView() {
  return parseInventory().sections.map((s) => ({
    title: s.title,
    items: s.items.map((i) => ({ name: i.name, props: i.props })),
  }));
}

/** Items already opened or with a use-by date, sorted by urgency. */
export function expiring(limitDays = 4) {
  const out = [];
  for (const s of inventoryView()) {
    for (const it of s.items) {
      const due = it.props['مصرف'] || it.props['انقضا'];
      if (!due) continue;
      const d = daysBetween(todayISO(), due);
      if (d === null) continue;
      if (d <= limitDays) out.push({ name: it.name, section: s.title, due, days: d, opened: it.props['بازشده'] || null });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

// ---------------------------------------------------------------- expenses

const money = (n) => toFaDigits(Number(n).toFixed(2));

function parseMoney(s) {
  return Number(toLatinDigits(String(s)).replace(/[^\d.\-]/g, '')) || 0;
}

export function parseExpenses() {
  const { expenses } = vaultPaths();
  const lines = readLines(expenses);
  const months = [];
  let month = null;
  let sub = null;
  lines.forEach((line, i) => {
    const h = line.match(/^##\s+(.+)$/);
    if (h) {
      month = { title: h[1].trim(), line: i, rows: [], rowLines: [], refunds: [], debts: [], stored: null, totalsLine: null };
      months.push(month);
      sub = null;
      return;
    }
    if (!month) return;
    const s = line.match(/^###\s+(.+)$/);
    if (s) {
      sub = s[1].trim();
      if (sub.startsWith('جمع')) month.totalsLine = i;
      return;
    }
    if (!line.startsWith('|')) return;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (!cells.length || cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) return;
    if (cells[0] === 'تاریخ' || cells[0] === 'دسته' || cells[0] === 'قلم') return;

    if (cells.length >= 5) {
      month.rows.push({ date: cells[0], store: cells[1], category: cells[2], item: cells[3], amount: parseMoney(cells[4]) });
      month.rowLines.push(i);
      return;
    }
    if (cells.length === 2) {
      const name = cells[0].replace(/\*\*/g, '').trim();
      const val = parseMoney(cells[1].replace(/\*\*/g, ''));
      if (name === 'جمع' || name === 'مجموع') {
        if (sub && sub.startsWith('جمع')) {
          month.stored = month.stored || { byCategory: {}, total: null };
          month.stored.total = val;
        }
        return;
      }
      if (sub && sub.startsWith('جمع')) {
        month.stored = month.stored || { byCategory: {}, total: null };
        month.stored.byCategory[name] = val;
      } else if (sub && sub.includes('برگشتی')) {
        month.refunds.push({ item: name, amount: val });
      } else if (sub && sub.includes('بدهی')) {
        month.debts.push({ item: name, amount: val });
      }
    }
  });
  return { lines, months };
}

export function computeTotals(rows) {
  const byCategory = {};
  const byStore = {};
  let total = 0;
  for (const r of rows) {
    byCategory[r.category] = (byCategory[r.category] || 0) + r.amount;
    byStore[r.store] = (byStore[r.store] || 0) + r.amount;
    total += r.amount;
  }
  return { byCategory, byStore, total };
}

/** Totals currently written in the file, so mismatches can be surfaced instead of overwritten. */
export function storedTotals() {
  const parsed = parseExpenses();
  return parsed.months[0] ? parsed.months[0].stored : null;
}

/** Month title ("اکتبر ۲۰۲۶") for a given date string. */
export function monthTitleFor(date) {
  const d = parseDate(date);
  if (d === null) return null;
  return monthTitleFa(d);
}

function createMonth(title) {
  const { expenses } = vaultPaths();
  const lines = readLines(expenses);
  const first = lines.findIndex((l) => /^##\s+/.test(l));
  const block = [
    `## ${title}`,
    '',
    '| تاریخ | فروشگاه | دسته | قلم | مبلغ |',
    '| --- | --- | --- | --- | --- |',
    '',
    '### جمع ماه',
    '',
    '| دسته | مبلغ |',
    '| --- | --- |',
    `| **مجموع** | **${money(0)}** |`,
    '',
    '---',
    '',
  ];
  lines.splice(first === -1 ? lines.length : first, 0, ...block);
  writeLines(expenses, lines);
}

export function expenseAdd({ date, store, category, item, amount }) {
  const { expenses } = vaultPaths();
  const title = monthTitleFor(date) || (parseExpenses().months[0]?.title ?? '');
  let parsed = parseExpenses();
  let month = parsed.months.find((m) => m.title === title);
  if (!month) {
    createMonth(title);
    parsed = parseExpenses();
    month = parsed.months.find((m) => m.title === title);
  }
  if (!month) throw new Error('جدول ماه پیدا نشد');
  const lastRow = month.rowLines.length ? month.rowLines[month.rowLines.length - 1] : month.line + 3;
  const row = `| ${date} | ${store} | ${category} | ${item} | ${toFaDigits(Number(amount).toFixed(2))} |`;
  parsed.lines.splice(lastRow + 1, 0, row);
  writeLines(expenses, parsed.lines);
  recomputeMonth(title);
}

function totalsBlock(m) {
  const { byCategory, byStore, total } = computeTotals(m.rows);
  return [
    '### جمع ماه',
    '',
    '| دسته | مبلغ |',
    '| --- | --- |',
    ...Object.entries(byCategory).map(([k, v]) => `| ${k} | ${money(v)} |`),
    `| **مجموع** | **${money(total)}** |`,
    '',
    'به تفکیک فروشگاه: ' + Object.entries(byStore).map(([k, v]) => `${k} ${money(v)}`).join(' · '),
    '',
  ];
}

export function recomputeMonth(title) {
  const { expenses } = vaultPaths();
  const parsed = parseExpenses();
  const m = parsed.months.find((x) => x.title === title);
  if (!m) return;
  const block = totalsBlock(m);
  if (m.totalsLine === null) {
    const at = m.rowLines.length ? m.rowLines[m.rowLines.length - 1] + 1 : m.line + 3;
    parsed.lines.splice(at, 0, '', ...block);
  } else {
    let end = m.totalsLine + 1;
    while (end < parsed.lines.length && !/^###\s|^##\s|^---/.test(parsed.lines[end])) end += 1;
    parsed.lines.splice(m.totalsLine, end - m.totalsLine, ...block);
  }
  writeLines(expenses, parsed.lines);
}

export function recomputeTotals() {
  for (const m of parseExpenses().months) recomputeMonth(m.title);
}

export function expensesView(index = 0) {
  const parsed = parseExpenses();
  if (!parsed.months.length) return null;
  const months = parsed.months.map((m) => {
    const computed = computeTotals(m.rows);
    const refundsTotal = m.refunds.reduce((n, r) => n + r.amount, 0);
    const debtsTotal = m.debts.reduce((n, r) => n + r.amount, 0);
    return {
      title: m.title,
      rows: m.rows,
      computed,
      stored: m.stored,
      refunds: m.refunds,
      refundsTotal,
      debts: m.debts,
      debtsTotal,
      net: computed.total - refundsTotal,
    };
  });
  const sel = Math.max(0, Math.min(index, months.length - 1));
  return { ...months[sel], months, selected: sel };
}

// ---------------------------------------------------------------- log

export function parseLog() {
  const { log } = vaultPaths();
  const lines = readLines(log);
  const entries = [];
  lines.forEach((line, i) => {
    const m = line.match(/^- (\S+?) — (.+)$/);
    if (m) entries.push({ date: m[1], text: m[2], line: i });
  });
  return { lines, entries };
}

export function logAdd(text, date = todayISO()) {
  const { log } = vaultPaths();
  const parsed = parseLog();
  const anchor = parsed.entries.length ? parsed.entries[parsed.entries.length - 1].line : parsed.lines.length - 1;
  parsed.lines.splice(anchor + 1, 0, `- ${date} — ${text}`);
  writeLines(log, parsed.lines);
}

export function logView() {
  return parseLog().entries.slice().reverse();
}

// ---------------------------------------------------------------- kitchen dashboard

export function kitchenView() {
  const { kitchen } = vaultPaths();
  const lines = readLines(kitchen);
  const sections = [];
  let section = null;
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      section = { title: line.replace(/^##\s+/, '').trim(), lines: [] };
      sections.push(section);
      continue;
    }
    if (section) section.lines.push(line);
  }
  const clean = (arr) => arr.map((l) => l.replace(/^>\s?\[![^\]]+\]\s*/, '').replace(/^>\s?/, '').replace(/^- \[[ x]\]\s*/, '').replace(/^-\s*/, '').trim()).filter(Boolean);
  const today = sections.find((s) => s.title.startsWith('امروز'));
  const soon = sections.find((s) => s.title.startsWith('زودمصرف'));
  const week = sections.find((s) => s.title.startsWith('برنامه این هفته'));
  const freezer = sections.find((s) => s.title.startsWith('فریزر'));
  return {
    today: today ? { title: today.title.replace('امروز — ', ''), lines: clean(today.lines) } : null,
    soon: soon ? clean(soon.lines) : [],
    week: week ? week.lines.filter((l) => l.startsWith('- ')).map((l) => ({
      done: /^- \[x\]/.test(l),
      text: l.replace(/^- \[[ x]\]\s*/, '').trim(),
    })) : [],
    freezer: freezer ? clean(freezer.lines) : [],
  };
}

// ---------------------------------------------------------------- recipes

function cleanYamlValue(value) {
  let v = String(value ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v;
}

function parseFrontmatter(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (!fm) return meta;
  let listKey = null;
  for (const raw of fm[1].split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && listKey) {
      const value = cleanYamlValue(item[1]);
      if (value) meta[listKey].push(value);
      continue;
    }
    const m = line.match(/^([\w-]+):\s*(.*)$/);
    if (!m) {
      if (line.trim()) listKey = null;
      continue;
    }
    const key = m[1];
    const rawValue = m[2].trim();
    if (rawValue === '') {
      meta[key] = [];
      listKey = key;
      continue;
    }
    listKey = null;
    let value = cleanYamlValue(rawValue);
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1).split(',').map(cleanYamlValue).filter(Boolean);
    }
    meta[key] = value;
  }
  return meta;
}

function recipeCategory(meta) {
  if (meta.category) return meta.category;
  const tags = Array.isArray(meta.tags) ? meta.tags : String(meta.tags || '').split(',').map((s) => s.trim());
  if (tags.includes('ایرانی')) return 'ایرانی';
  if (tags.includes('ایتالیایی') || tags.includes('پاستا')) return 'ایتالیایی';
  if (tags.includes('فرنگی')) return 'فرنگی';
  if (tags.includes('آسیایی') || tags.includes('نودل')) return 'آسیایی';
  return 'سایر';
}

function recipeFiles() {
  const { recipes } = vaultPaths();
  if (!fs.existsSync(recipes)) return [];
  const out = [];
  for (const entry of fs.readdirSync(recipes, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) {
      if (entry.name === 'assets') continue;
      for (const sub of fs.readdirSync(path.join(recipes, entry.name), { withFileTypes: true })) {
        if (sub.isFile() && sub.name.endsWith('.md')) out.push(path.join(entry.name, sub.name));
      }
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      out.push(entry.name);
    }
  }
  return out;
}

export function recipesList() {
  const { recipes } = vaultPaths();
  const items = [];
  for (const rel of recipeFiles()) {
    const full = path.join(recipes, rel);
    const text = fs.readFileSync(full, 'utf8');
    const meta = parseFrontmatter(text);
    const h1 = text.match(/^#\s+(.+)$/m);
    const name = String(meta.title || (h1 ? h1[1] : '')).trim() || path.basename(rel, '.md');
    const id = rel.replace(/\.md$/, '');
    const tags = Array.isArray(meta.tags) ? meta.tags : (meta.tags ? String(meta.tags).split(',').map((s) => s.trim()) : []);
    const isCollection = meta.type === 'index';
    const afterH1 = text.split(/^#\s+.+$/m)[1] || '';
    const summary = meta.summary || afterH1.split('\n').map((l) => l.trim())
      .find((l) => l && !l.startsWith('>') && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('!')) || '';
    items.push({
      id,
      name,
      summary: String(summary).replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').slice(0, 190),
      kind: isCollection ? 'collection' : 'recipe',
      featured: isCollection ? meta.featured !== 'false' : false,
      category: isCollection ? 'مجموعه‌ها' : recipeCategory(meta),
      time: meta.time != null && meta.time !== '' ? Number(toLatinDigits(String(meta.time))) || null : null,
      servings: meta.servings != null && meta.servings !== '' ? Number(toLatinDigits(String(meta.servings))) || null : null,
      tags,
      image: meta.image_local || meta.image || null,
      imageSource: meta.image || null,
      source: meta.source || null,
      favorite: String(meta.favorite).toLowerCase() === 'true',
      timeSource: meta.time_source || (meta.time ? 'site' : null),
      mtime: fs.statSync(full).mtimeMs,
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name, 'fa'));
}

function recipePath(name) {
  const { recipes } = vaultPaths();
  const clean = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.split('/').some((p) => p === '..' || p === '.')) throw new Error('نام دستور نامعتبر است');
  const file = path.join(recipes, clean + '.md');
  if (!file.startsWith(recipes + path.sep)) throw new Error('نام دستور نامعتبر است');
  if (!fs.existsSync(file)) throw new Error('دستور پیدا نشد');
  return file;
}

export function recipeText(name) {
  return fs.readFileSync(recipePath(name), 'utf8');
}

let navabImageLookup = null;
export function localImageFor(url) {
  if (!url) return null;
  if (!navabImageLookup) {
    try {
      const data = path.join(HERE, '..', 'data');
      const imageMap = JSON.parse(fs.readFileSync(path.join(data, 'navab-image-map.json'), 'utf8'));
      const crawl = JSON.parse(fs.readFileSync(path.join(data, 'navab-recipes.json'), 'utf8')).recipes;
      navabImageLookup = new Map();
      for (const r of crawl) {
        if (r.image && imageMap[r.slug]) navabImageLookup.set(r.image, imageMap[r.slug]);
      }
    } catch {
      navabImageLookup = new Map();
    }
  }
  return navabImageLookup.get(url) || navabImageLookup.get(decodeURI(url)) || null;
}

export function recipeFavorite(name, favorite) {
  const file = recipePath(name);
  const lines = readLines(file);
  const on = favorite === true || favorite === 'true' || favorite === 1;
  if (lines[0] === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l === '---');
    if (end > 0) {
      const idx = lines.findIndex((l, i) => i > 0 && i < end && /^favorite\s*:/.test(l));
      if (idx > 0) lines[idx] = `favorite: ${on}`;
      else lines.splice(end, 0, `favorite: ${on}`);
      writeLines(file, lines);
      return on;
    }
  }
  lines.unshift('---', `favorite: ${on}`, '---', '');
  writeLines(file, lines);
  return on;
}

// ---------------------------------------------------------------- compact summary for the agent

export function summaryText() {
  const shop = shoppingView();
  const pending = shop.flatMap((s) => [...s.items, ...s.groups.flatMap((g) => g.items)]).filter((i) => !i.done);
  const exp = expiring(7);
  const expData = expensesView();
  const k = kitchenView();
  const today = todayISO();
  const out = [];
  out.push(`امروز: ${today}`);
  if (k.today) out.push(`برنامه: ${k.today.title} — ${k.today.lines.slice(0, 2).join(' / ')}`);
  out.push(`خرید باقی‌مانده (${pending.length}): ${pending.map((p) => p.text).join(' · ') || 'خالی'}`);
  out.push(`زودمصرف: ${exp.map((e) => `${e.name}${e.days < 0 ? ' (گذشته)' : e.days === 0 ? ' (امروز)' : ` (${toFaDigits(e.days)} روز)`}`).join(' · ') || 'ندارد'}`);
  if (expData) {
    const storedTotal = expData.stored?.total ?? null;
    const computed = expData.computed.total;
    const mismatch = storedTotal !== null && Math.abs(storedTotal - computed) > 0.005;
    out.push(`خرج ماه: ${money(computed)}${mismatch ? ` (در فایل ${money(storedTotal)} — اختلاف)` : ''} · ${Object.entries(expData.computed.byCategory).map(([k2, v]) => `${k2} ${money(v)}`).join(' · ')}`);
  }
  const inv = inventoryView();
  out.push(`موجودی: ${inv.reduce((n, s) => n + s.items.length, 0)} قلم در ${inv.length} دسته`);
  return out.join('\n');
}

export { readLines, writeLines, parseMoney, money };
