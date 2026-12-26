import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import * as store from './lib/store.mjs';
import { render } from './lib/md.mjs';
import { todayISO, weekdayFa, parseDate } from './lib/date.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PUBLIC = path.join(HERE, 'public');
const CFG_FILE = path.join(HERE, 'config.json');

const readCfg = () => JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
const BASIC = process.env.KITCHEN_BASIC === '1' || readCfg().basic === true;
const AUTH_USER = process.env.KITCHEN_AUTH_USER || '';
const AUTH_PASS = process.env.KITCHEN_AUTH_PASS || '';
const AUTH_ON = Boolean(AUTH_USER && AUTH_PASS);
const sameSecret = (a, b) => {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};
function basicAuthOk(req) {
  if (!AUTH_ON) return true;
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Basic ')) return false;
  let decoded = '';
  try { decoded = Buffer.from(header.slice(6), 'base64').toString('utf8'); } catch { return false; }
  const colon = decoded.indexOf(':');
  if (colon < 0) return false;
  return sameSecret(decoded.slice(0, colon), AUTH_USER) && sameSecret(decoded.slice(colon + 1), AUTH_PASS);
}
const execFileP = promisify(execFile);
function voiceModel() {
  if (process.env.KITCHEN_WHISPER_MODEL) return process.env.KITCHEN_WHISPER_MODEL;
  const best = path.join(HERE, 'models', 'ggml-large-v3.bin');
  return fs.existsSync(best) ? best : path.join(HERE, 'models', 'ggml-large-v3-turbo.bin');
}
const VOICE_PROMPT = process.env.KITCHEN_WHISPER_PROMPT || 'جمله‌های فارسی آشپزی و خرید: لیست خرید را چک کن. شیر و قارچ هم لازم دارم. فردا ناهار قیمه داریم. ماست، گوجه‌فرنگی، برنج و لپه را بنویس.';
const OCR_BIN = path.join(HERE, 'bin', 'ocr');
const writeCfg = (cfg) => fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2) + '\n');

// The app chat always runs on the best free model available in OpenCode.
// Fallbacks only kick in when the primary is rate-limited / out of quota.
const DEFAULT_MODEL = { providerID: 'opencode', id: 'deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash Free' };
const DEFAULT_FALLBACKS = [
  { providerID: 'opencode', id: 'glm-5.3-flash-free', name: 'GLM-5.3-Flash Free' },
  { providerID: 'opencode', id: 'mimo-v2.6-flash-free', name: 'MiMo-V2.6-Flash Free' },
  { providerID: 'opencode', id: 'nemotron-3-ultra-free', name: 'Nemotron 3 Ultra Free' },
  { providerID: 'opencode', id: 'nemotron-3.5-lightning-free', name: 'Nemotron 3.5 Lightning Free' },
  { providerID: 'opencode', id: 'beam-free', name: 'Beam Free' },
];
const MODEL_COOLDOWN_MS = 20 * 60 * 1000;
const modelDown = new Map();
let activeModel = null;

function primaryModel(cfg) {
  const m = cfg.model || {};
  return {
    providerID: m.providerID || DEFAULT_MODEL.providerID,
    id: m.id || DEFAULT_MODEL.id,
    name: m.name || DEFAULT_MODEL.name,
  };
}

function modelChain(cfg) {
  const extra = Array.isArray(cfg.model?.fallbacks) ? cfg.model.fallbacks : DEFAULT_FALLBACKS;
  const out = [];
  const seen = new Set();
  for (const raw of [primaryModel(cfg), ...extra]) {
    if (!raw || !raw.id) continue;
    const m = {
      providerID: raw.providerID || 'opencode',
      id: raw.id,
      name: raw.name || raw.id,
    };
    const key = `${m.providerID}/${m.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

const modelKey = (m) => `${m.providerID}/${m.id}`;
const modelRef = (m) => ({ providerID: m.providerID, id: m.id });

let modelCatalog = null;
let freeCatalog = [];
let modelCatalogAt = 0;
async function refreshModelCatalog(force = false) {
  if (!force && modelCatalog && Date.now() - modelCatalogAt < 5 * 60 * 1000) return modelCatalog;
  try {
    const cfg = readCfg();
    const loc = encodeURIComponent(cfg.vault || '');
    const data = await oc(`/api/model?location%5Bdirectory%5D=${loc}`);
    const list = Array.isArray(data.data) ? data.data : [];
    const set = new Set(list.filter((m) => m.enabled !== false).map((m) => `${m.providerID}/${m.id}`));
    const free = [];
    for (const m of list) {
      if (m.enabled === false || m.status === 'deprecated') continue;
      const costs = Array.isArray(m.cost) ? m.cost : [];
      if (!costs.length || !costs.every((c) => Number(c.input) === 0 && Number(c.output) === 0)) continue;
      const caps = m.capabilities || {};
      const inputs = Array.isArray(caps.input) ? caps.input : [];
      const outputs = Array.isArray(caps.output) ? caps.output : [];
      if (!inputs.includes('text') || !outputs.includes('text')) continue;
      if (caps.tools === false) continue;
      if (m.id === 'flint-40b-free') continue;
      free.push({ providerID: m.providerID, id: m.id, name: m.name || m.id, released: Number(m.time?.released) || 0 });
    }
    free.sort((a, b) => b.released - a.released);
    const hasChainModel = modelChain(cfg).some((m) => set.has(modelKey(m)));
    if (set.size && (hasChainModel || free.length)) {
      modelCatalog = set;
      freeCatalog = free;
      modelCatalogAt = Date.now();
    } else {
      modelCatalog = null;
      freeCatalog = [];
    }
  } catch (e) {
    console.error(new Date().toISOString(), 'model catalog failed', String(e.message || e).slice(0, 160));
  }
  return modelCatalog;
}

function pickModel(cfg, exclude = new Set()) {
  const now = Date.now();
  for (const m of modelChain(cfg)) {
    const key = modelKey(m);
    if (exclude.has(key)) continue;
    if (modelCatalog && !modelCatalog.has(key)) continue;
    if ((modelDown.get(key) || 0) > now) continue;
    return m;
  }
  // Last resort: any other available free text model, newest first.
  for (const m of freeCatalog) {
    const key = modelKey(m);
    if (exclude.has(key)) continue;
    if (modelCatalog && !modelCatalog.has(key)) continue;
    if ((modelDown.get(key) || 0) > now) continue;
    return m;
  }
  return null;
}

function markModelDown(m, err) {
  const key = modelKey(m);
  modelDown.set(key, Date.now() + MODEL_COOLDOWN_MS);
  console.error(new Date().toISOString(), 'model down', key, String(err?.message || err).slice(0, 240));
}

function markModelOk(m) {
  modelDown.delete(modelKey(m));
  activeModel = m;
}

async function setSessionModel(sessionID, m) {
  await oc(`/api/session/${sessionID}/model`, {
    method: 'POST',
    body: JSON.stringify({ model: modelRef(m) }),
  });
}

function isModelFailure(err) {
  const s = String(err?.message || err).toLowerCase();
  if (/opencode (401|403)\b/.test(s)) return false;
  return /(429|402|rate.?limit|quota|exhaust|credit|capacity|overload|model.*(not found|unavailable|disabled)|no available model|too many requests)/.test(s);
}

// ------------------------------------------------------------ opencode proxy

let cachedUrl = null;

function serviceUrl() {
  if (process.env.OPENCODE_URL) return process.env.OPENCODE_URL.replace(/\/$/, '');
  if (cachedUrl) return cachedUrl;
  try {
    const out = execFileSync('opencode', ['service', 'status'], { encoding: 'utf8' }).trim();
    const m = out.match(/https?:\/\/[^\s]+/);
    if (m) { cachedUrl = m[0].replace(/\/$/, ''); return cachedUrl; }
  } catch {}
  throw new Error('سرور opencode در دسترس نیست');
}

function authHeader() {  const cfgPath = path.join(os.homedir(), '.config', 'opencode', 'service.json');
  const { password } = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  return 'Basic ' + Buffer.from(`opencode:${password}`).toString('base64');
}

async function oc(pathname, opts = {}) {
  const res = await fetch(serviceUrl() + pathname, {
    ...opts,
    headers: { Authorization: authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`opencode ${res.status}: ${text.slice(0, 300)}`);
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

const normText = (s) => String(s || '').replace(/[\u200c\u2066-\u2069\s]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sessionState(id) {
  try {
    const s = await oc(`/api/session/${id}`);
    const sess = s.data || s;
    const t = sess.time || {};
    const busy = t.idle == null ? false : (t.updated || 0) > t.idle;
    return { busy, updated: t.updated || 0, idle: t.idle ?? null };
  } catch {
    return { busy: false, updated: 0, idle: null };
  }
}

// Watch a turn: if the provider reports a model/quota error, switch to the
// next free model and retry the same text. A parked prompt (never admitted)
// is flushed with interrupt+resume, as before.
async function watchChat(sessionID, text, model, attempt = 0, since = Date.now()) {
  const target = normText(text);
  if (!target) return;
  let stagnant = 0;
  for (let i = 0; i < 48; i += 1) {
    await sleep(2500);
    let data;
    try {
      data = await oc(`/api/session/${sessionID}/message?limit=50&order=desc`);
    } catch {
      continue;
    }
    const msgs = (data.data || []).slice().reverse();
    let ui = -1;
    for (let j = msgs.length - 1; j >= 0; j -= 1) {
      const m = msgs[j];
      if (m.type === 'user' && (m.time?.created || 0) >= since - 2000 && normText(m.text).includes(target)) {
        ui = j;
        break;
      }
    }
    if (ui < 0) {
      stagnant += 1;
      if (stagnant >= 4) {
        try {
          await oc(`/api/session/${sessionID}/interrupt?resume=true`, { method: 'POST' });
          console.log(new Date().toISOString(), 'chat/unstick', sessionID);
        } catch (e) {
          console.error(new Date().toISOString(), 'chat/unstick failed', sessionID, String(e.message || e));
        }
        return;
      }
      continue;
    }
    const assistants = msgs.slice(ui + 1).filter((m) => m.type === 'assistant');
    if (!assistants.length) continue;
    const last = assistants[assistants.length - 1];
    const hasText = Array.isArray(last.content) && last.content.some((p) => p.type === 'text' && String(p.text || '').trim());
    const err = last.error || null;
    if ((err || last.finish === 'error') && !hasText) {
      const errText = err ? [err.type, err.message, err.response?.body].filter(Boolean).join(' ') : '';
      if (!isModelFailure({ message: errText })) return;
      if (attempt >= 2) return;
      markModelDown(model, errText);
      await refreshModelCatalog(true);
      const cfg = readCfg();
      const next = pickModel(cfg, new Set([modelKey(model)]));
      if (!next) return;
      try {
        await setSessionModel(sessionID, next);
      } catch (e) {
        markModelDown(next, e);
        return;
      }
      activeModel = next;
      console.log(new Date().toISOString(), 'async fallback', modelKey(model), '->', modelKey(next), errText.slice(0, 120));
      const retryAt = Date.now();
      try {
        await oc(`/api/session/${sessionID}/prompt`, {
          method: 'POST',
          body: JSON.stringify({ text, delivery: 'queue' }),
        });
      } catch (e) {
        console.error(new Date().toISOString(), 'fallback prompt failed', String(e.message || e));
        return;
      }
      return watchChat(sessionID, text, next, attempt + 1, retryAt);
    }
    if (hasText) return;
  }
}

async function ensureSession() {
  const cfg = readCfg();
  await refreshModelCatalog();
  let want = pickModel(cfg);
  if (!want) throw new Error('همه مدل‌های آزاد موقتاً در دسترس نیستند؛ چند دقیقه بعد دوباره تلاش کن');
  let info;
  try {
    const s = await oc(`/api/session/${cfg.sessionID}`);
    info = s.data || s;
  } catch {
    const created = await oc('/api/session', {
      method: 'POST',
      body: JSON.stringify({ title: 'آشپزخانه', location: { directory: cfg.vault }, model: modelRef(want) }),
    });
    info = created.data || created;
    cfg.sessionID = info.id;
    writeCfg(cfg);
    activeModel = want;
    return info.id;
  }
  const cur = info.model || {};
  if (cur.providerID !== want.providerID || cur.id !== want.id) {
    const tried = new Set();
    let ok = false;
    while (want) {
      tried.add(modelKey(want));
      try {
        await setSessionModel(cfg.sessionID, want);
        activeModel = want;
        console.log(new Date().toISOString(), 'model set', modelKey(want));
        ok = true;
        break;
      } catch (e) {
        markModelDown(want, e);
        want = pickModel(cfg, tried);
      }
    }
    if (!ok) throw new Error('هیچ مدل آزادی برای این گفت‌وگو در دسترس نیست');
  } else {
    activeModel = want;
  }
  return cfg.sessionID;
}

function state() {
  const cfg = readCfg();
  const today = todayISO();
  const shown = activeModel || primaryModel(cfg);
  return {
    today,
    weekday: weekdayFa(parseDate(today)),
    basic: BASIC,
    kitchen: store.kitchenView(),
    expiring: store.expiring(),
    shopping: store.shoppingView(),
    purchased: store.purchasedView(),
    inventory: store.inventoryView(),
    expenses: store.expensesView(),
    recipes: store.recipesList(),
    depleted: store.depletedView(),
    model: BASIC ? null : { providerID: shown.providerID, id: shown.id, name: shown.name },
  };
}

const ops = {
  'shop.add': (b) => {
    const group = b.group || store.inferShoppingGroup(b.text);
    if (!group) return { needsCategory: true, text: b.text };
    store.shoppingAdd(b.text, {
      section: b.section || 'لیست خرید',
      group,
      note: b.note || '',
      link: b.link || '',
      teach: b.group != null,
    });
    return { group };
  },
  'shop.import': (b) => {
    if (!Array.isArray(b.items) || b.items.length > 200) throw new Error('items باید آرایه‌ای با حداکثر ۲۰۰ قلم باشد');
    const items = b.items.map((item) => {
      if (!item || typeof item.name !== 'string' || !item.name.trim()) throw new Error('هر قلم باید name داشته باشد');
      if (item.category != null && typeof item.category !== 'string') throw new Error('category باید متن باشد');
      return item;
    });
    const results = [];
    for (const item of items) {
      const group = item.category || store.inferShoppingGroup(item.name);
      if (!group) { results.push({ name: item.name, needsCategory: true }); continue; }
      store.shoppingAdd(item.name, { section: 'لیست خرید', group, teach: item.category != null });
      results.push({ name: item.name, category: group, added: true });
    }
    return { items: results, added: results.filter((x) => x.added).length, needsCategory: results.filter((x) => x.needsCategory).map((x) => x.name) };
  },
  'shop.note': (b) => store.shoppingNote(b.text, { note: b.note || '', link: b.link || '' }),
  'shop.toggle': (b) => store.shoppingToggle(b.text),
  'shop.star': (b) => store.shoppingStar(b.text, b.starred !== false),
  'shop.move': (b) => store.shoppingMove(b.text, b.group),
  'shop.remove': (b) => store.shoppingRemove(b.text),
  'shop.purchase': (b) => store.shoppingPurchase(b.text, b.group || null),
  'inv.add': (b) => {
    const section = b.section || store.inferInventorySection(b.name);
    if (!section) return { needsCategory: true, name: b.name };
    store.inventoryAdd(b.name, { section, props: b.props || {}, teach: b.section != null });
    return { section };
  },
  'category.learn': (b) => store.categoryLearn(b.name, b.kind, b.category),
  'category.forget': (b) => store.categoryForget(b.name, b.kind),
  'category.map': (b) => store.categoryList(b.kind || null),
  'inv.remove': (b) => store.inventoryRemove(b.name),
  'inv.set': (b) => store.inventorySet(b.name, b.prop, b.value),
  'inv.low': (b) => store.inventoryLow(b.name, b.low !== false),
  'expense.add': (b) => store.expenseAdd({
    date: b.date,
    store: b.store,
    category: b.category,
    item: b.item,
    amount: b.amount,
  }),
  'expense.recompute': () => store.recomputeTotals(),
  'recipe.favorite': (b) => store.recipeFavorite(b.name, b.favorite),
  'depleted.add': (b) => store.depletedAdd(b.name, { qty: b.qty || '', why: b.why || 'تمام شد', date: b.date, section: b.section || '' }),
  'depleted.bought': (b) => store.depletedBought(b.name),
  'depleted.remove': (b) => store.depletedRemove(b.name),
  'log.add': (b) => store.logAdd(b.text, b.date),
};

// ------------------------------------------------------------ http

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 5e6) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function readRaw(req, limit = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) reject(new Error('صدا بیش از حد بزرگ است'));
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (!basicAuthOk(req)) {
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Kitchen", charset="UTF-8"',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      return res.end('Authentication required');
    }
    if (url.pathname.startsWith('/api/') && req.method !== 'GET' && req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host) {
          return send(res, 403, { error: 'origin not allowed' });
        }
      } catch {
        return send(res, 403, { error: 'origin not allowed' });
      }
    }
    if (BASIC && (url.pathname === '/api/voice' || url.pathname.startsWith('/api/chat/') || url.pathname.startsWith('/api/receipt'))) {
      return send(res, 503, { error: 'در نسخهٔ پایه غیرفعال است' });
    }

    // static
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/receipts/')) {
      const rel = url.pathname === '/' ? '/index.html' : url.pathname;
      const file = path.join(PUBLIC, path.normalize(rel).replace(/^\/+/, ''));
      if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
    }

    if (url.pathname === '/api/state') return send(res, 200, state());

    if (url.pathname === '/api/summary') return send(res, 200, store.summaryText(), 'text/plain; charset=utf-8');

    if (url.pathname === '/api/recipe') {
      const name = url.searchParams.get('name') || '';
      const text = store.recipeText(name);
      let html = render(text);
      // Recipe bodies keep the original source URL; the app swaps it for the
      // cached local copy so recipe photos work offline.
      html = html.replace(/(<img\b[^>]*\bsrc=")([^"]+)(")/g, (match, start, src, end) => {
        const local = store.localImageFor(src.replace(/&amp;/g, '&'));
        return local ? `${start}${local}${end}` : match;
      });
      return send(res, 200, { name, raw: text, html });
    }

    if (url.pathname === '/api/voice' && req.method === 'POST') {
      const voicePath = voiceModel();
      if (!fs.existsSync(voicePath)) {
        return send(res, 503, { error: 'مدل گفتار نصب نشده است' });
      }
      const audio = await readRaw(req);
      if (audio.length < 1200) return send(res, 400, { error: 'صدا خیلی کوتاه است' });
      const base = path.join(os.tmpdir(), 'kitchen-voice-' + Date.now() + '-' + process.pid);
      const src = base + '.webm';
      const wav = base + '.wav';
      fs.writeFileSync(src, audio);
      try {
        await execFileP('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
        let mean = 0;
        try {
          const probe = await execFileP('ffmpeg', ['-i', wav, '-af', 'volumedetect', '-f', 'null', '-']);
          const m = String(probe.stderr || '').match(/mean_volume:\s*(-?[\d.]+) dB/);
          if (m) mean = Number(m[1]);
        } catch (e) {
          const m = String(e.stderr || '').match(/mean_volume:\s*(-?[\d.]+) dB/);
          if (m) mean = Number(m[1]);
        }
        if (mean < -45) {
          console.log(new Date().toISOString(), 'voice silent', mean);
          return send(res, 200, { ok: true, text: '' });
        }
        await execFileP('whisper-cli', [
          '-m', voicePath, '-f', wav, '-l', 'fa', '-nt', '-np', '-otxt', '-of', base,
          '-t', String(Math.min(8, os.cpus().length)), '-sns', '--prompt', VOICE_PROMPT,
        ], { maxBuffer: 8 * 1024 * 1024 });
        let text = '';
        try { text = fs.readFileSync(base + '.txt', 'utf8'); } catch {}
        text = text.replace(/\[.*?\]/g, ' ').replace(/\s+/g, ' ')
          .replace(/\u064A/g, '\u06CC').replace(/\u0643/g, '\u06A9').trim();
        if (!/[\u0600-\u06FF]/.test(text)) text = '';
        console.log(new Date().toISOString(), 'voice', audio.length, 'bytes', '->', text.slice(0, 60));
        return send(res, 200, { ok: true, text });
      } catch (e) {
        console.error(new Date().toISOString(), 'voice error', String(e.message || e));
        return send(res, 500, { error: 'تبدیل صدا نشد' });
      } finally {
        for (const f of [src, wav, base + '.txt']) { try { fs.unlinkSync(f); } catch {} }
      }
    }

    if (url.pathname === '/api/receipt' && req.method === 'POST') {
      const rawType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const extMap = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp' };
      const ext = extMap[rawType];
      if (!ext) return send(res, 415, { error: 'فقط عکس (JPG، PNG، HEIC یا WebP)' });
      const buf = await readRaw(req, 30 * 1024 * 1024);
      if (buf.length < 1000) return send(res, 400, { error: 'عکس خیلی کوچک است' });
      const cfg = readCfg();
      const dir = path.join(cfg.vault, 'Household', 'Receipts');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const name = `${stamp}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      let abs = path.join(dir, name);
      fs.writeFileSync(abs, buf);
      // HEIC cannot be previewed in desktop browsers: keep a JPEG copy instead.
      try {
        if (/\.(heic|heif)$/i.test(abs)) {
          const jpg = abs.replace(/\.[^.]+$/, '.jpg');
          execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', abs, '--out', jpg], { stdio: 'ignore' });
          if (fs.existsSync(jpg) && fs.statSync(jpg).size > 1000) {
            fs.unlinkSync(abs);
            abs = jpg;
          }
        }
      } catch (e) {
        console.error('heic convert failed', String(e.message || e));
      }
      const finalName = path.basename(abs);
      let text = '';
      let warning = '';
      if (fs.existsSync(OCR_BIN)) {
        try {
          const out = await execFileP(OCR_BIN, [abs], { maxBuffer: 8 * 1024 * 1024 });
          const parsed = JSON.parse(String(out.stdout || '{}'));
          text = String(parsed.text || '').trim();
        } catch (e) {
          warning = 'خواندن خودکار متن انجام نشد؛ می‌توانی دستی بنویسی.';
          console.error(new Date().toISOString(), 'ocr error', String(e.message || e));
        }
      } else {
        warning = 'ابزار خواندن متن نصب نیست.';
      }
      const noteAbs = abs.replace(/\.[^.]+$/, '.txt');
      fs.writeFileSync(noteAbs, text, 'utf8');
      console.log(new Date().toISOString(), 'receipt', finalName, buf.length, 'bytes', text.length, 'chars');
      return send(res, 200, {
        ok: true,
        path: abs,
        rel: path.relative(cfg.vault, abs),
        name: finalName,
        text,
        note: noteAbs,
        noteRel: path.relative(cfg.vault, noteAbs),
        warning,
      });
    }

    if (url.pathname === '/api/receipt/note' && req.method === 'POST') {
      const body = await readBody(req);
      const cfg = readCfg();
      const dir = path.join(cfg.vault, 'Household', 'Receipts');
      const abs = path.resolve(String(body.path || ''));
      if (!abs.startsWith(dir + path.sep) || !abs.endsWith('.txt')) {
        return send(res, 400, { error: 'مسیر نامعتبر' });
      }
      fs.writeFileSync(abs, String(body.text ?? ''), 'utf8');
      return send(res, 200, { ok: true });
    }

    if (url.pathname === '/api/receipts' && req.method === 'GET') {
      const cfg = readCfg();
      const dir = path.join(cfg.vault, 'Household', 'Receipts');
      let items = [];
      try {
        items = fs.readdirSync(dir)
          .filter((f) => /\.(jpe?g|png|heic|heif|webp)$/i.test(f))
          .sort().reverse().slice(0, 12)
          .map((f) => ({ name: f, url: '/receipts/' + encodeURIComponent(f) }));
      } catch {}
      return send(res, 200, { items });
    }

    if (url.pathname.startsWith('/receipts/') && req.method === 'GET') {
      const cfg = readCfg();
      const dir = path.join(cfg.vault, 'Household', 'Receipts');
      const name = path.basename(decodeURIComponent(url.pathname.slice('/receipts/'.length)));
      const abs = path.join(dir, name);
      if (!abs.startsWith(dir + path.sep) || !fs.existsSync(abs)) return send(res, 404, { error: 'not found' });
      const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic', '.heif': 'image/heif', '.webp': 'image/webp' }[path.extname(abs).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      return fs.createReadStream(abs).pipe(res);
    }

    if (url.pathname === '/api/op' && req.method === 'POST') {
      const body = await readBody(req);
      const fn = ops[body.op];
      if (!fn) return send(res, 400, { error: 'عملیات ناشناخته: ' + body.op });
      const result = await fn(body);
      return send(res, 200, { ok: true, result: result ?? null });
    }

    if (url.pathname === '/api/chat/messages') {
      const sessionID = await ensureSession();
      const data = await oc(`/api/session/${sessionID}/message?limit=150&order=desc`);
      const raw = (data.data || []).slice().reverse();

      // Split into turns at user messages, keep every content part in order.
      const turns = [];
      for (const m of raw) {
        if (m.type === 'user') {
          turns.push({ role: 'user', text: m.text || '', tools: [], created: m.time?.created || 0 });
          continue;
        }
        const last = turns[turns.length - 1];
        const parts = Array.isArray(m.content) ? m.content : [];
        if (last && last.role === 'assistant') {
          last.parts.push(...parts);
          if (m.error) last.errors.push(m.error);
          last.created = m.time?.created || last.created;
        } else {
          turns.push({ role: 'assistant', parts: [...parts], errors: m.error ? [m.error] : [], created: m.time?.created || 0 });
        }
      }

      // Inside a turn only the text produced after the final tool call is the answer.
      const final = turns.map((t) => {
        if (t.role === 'user') return { id: 'u' + t.created, role: 'user', text: t.text, tools: [], created: t.created };
        const parts = t.parts || [];
        let lastTool = -1;
        parts.forEach((p, i) => { if (p.type === 'tool') lastTool = i; });
        const texts = parts
          .map((p, i) => ({ ...p, i }))
          .filter((p) => p.type === 'text' && p.i > lastTool)
          .map((p) => String(p.text || ''));
        const isFa = (s) => /[\u0600-\u06FF]/.test(s);
        let text = [...texts].reverse().find(isFa) || texts[texts.length - 1] || '';
        if (!text) {
          const before = parts.filter((p) => p.type === 'text').map((p) => String(p.text || ''));
          text = [...before].reverse().find(isFa) || before[before.length - 1] || '';
        }
        text = text.replace(/^[\s\S]*<\/think>\s*/, '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
        const err = (t.errors || []).slice(-1)[0];
        const errText = err ? [err.type, err.message, err.response?.body].filter(Boolean).join(' — ') : '';
        if (errText) {
          const note = `⚠️ خطای مدل\n\n\`\`\`\n${errText.slice(0, 1200)}\n\`\`\``;
          text = text ? `${text}\n\n${note}` : note;
        }
        const tools = parts.filter((p) => p.type === 'tool').map((p) => ({ name: p.name, status: p.state?.status || 'done' }));
        return { id: 'a' + t.created, role: 'assistant', text, html: render(text), tools, created: t.created };
      }).filter((t) => t.role === 'user' || t.text || t.tools.length);

      // A model fallback retries with the same user text; hide the duplicate user bubble.
      const cleaned = [];
      for (const t of final) {
        const prev = cleaned[cleaned.length - 1];
        if (t.role === 'user' && prev && prev.role === 'user' && prev.text === t.text) continue;
        cleaned.push(t);
      }
      final.length = 0;
      final.push(...cleaned);

      const lastTurn = final[final.length - 1];
      let busy = lastTurn ? lastTurn.role === 'user' : false;
      try {
        const s = await oc(`/api/session/${sessionID}`);
        const sess = s.data || s;
        const idle = sess.time?.idle;
        if (idle != null) busy = (sess.time?.updated || 0) > idle;
      } catch {}

      const shownModel = activeModel || pickModel(cfg) || primaryModel(cfg);
      return send(res, 200, { items: final.slice(-40), busy, model: { providerID: shownModel.providerID, id: shownModel.id, name: shownModel.name } });
    }

    if (url.pathname === '/api/chat/sessions') {
      const data = await oc('/api/session?limit=25&order=desc');
      const items = (data.data || []).map((s) => ({ id: s.id, title: s.title || 'بدون عنوان', time: s.time?.updated || s.time?.created || 0 }));
      return send(res, 200, { items, current: readCfg().sessionID });
    }

    if (url.pathname === '/api/chat/session' && req.method === 'POST') {
      const body = await readBody(req);
      const cfg = readCfg();
      cfg.sessionID = body.id;
      writeCfg(cfg);
      return send(res, 200, { ok: true });
    }

    if (url.pathname === '/api/chat/new' && req.method === 'POST') {
      const cfg = readCfg();
      await refreshModelCatalog();
      const freshModel = pickModel(cfg) || primaryModel(cfg);
      const res2 = await oc('/api/session', {
        method: 'POST',
        body: JSON.stringify({
          title: `آشپزخانه — ${todayISO()}`,
          location: { directory: cfg.vault },
          model: modelRef(freshModel),
        }),
      });
      const info = res2.data || res2;
      cfg.sessionID = info.id;
      writeCfg(cfg);
      activeModel = freshModel;
      return send(res, 200, { id: info.id });
    }

    if (url.pathname === '/api/chat/send' && req.method === 'POST') {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return send(res, 400, { error: 'متن خالی است' });
      const cfg = readCfg();
      const vaultAbs = path.resolve(cfg.vault);
      const files = (Array.isArray(body.files) ? body.files : []).slice(0, 6).map((p) => {
        const abs = path.resolve(String(p));
        if (!abs.startsWith(vaultAbs + path.sep)) throw new Error('مسیر فایل مجاز نیست');
        return { uri: encodeURI('file://' + abs), name: path.basename(abs), description: 'عکس رسید خرید' };
      });
      const sessionID = await ensureSession();
      let { busy, updated } = await sessionState(sessionID);
      // A run that has not written anything for two minutes is stale: unstick it first.
      if (busy && updated && Date.now() - updated > 120000) {
        try {
          await oc(`/api/session/${sessionID}/interrupt?resume=true`, { method: 'POST' });
          console.log(new Date().toISOString(), 'chat/pre-unstick', sessionID);
          busy = false;
        } catch {}
      }
      let model = activeModel || pickModel(cfg) || primaryModel(cfg);
      const tried = new Set([modelKey(model)]);
      let lastErr = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const sentAt = Date.now();
          await oc(`/api/session/${sessionID}/prompt`, {
            method: 'POST',
            body: JSON.stringify({ text, delivery: busy ? 'steer' : 'queue', ...(files.length ? { files } : {}) }),
          });
          markModelOk(model);
          console.log(new Date().toISOString(), 'chat/send ok', sessionID, modelKey(model), busy ? 'steer' : 'queue', files.length + ' files', JSON.stringify(text.slice(0, 40)));
          watchChat(sessionID, text, model, 0, sentAt).catch(() => {});
          return send(res, 200, { ok: true, model: { providerID: model.providerID, id: model.id, name: model.name } });
        } catch (e) {
          lastErr = e;
          if (!isModelFailure(e)) throw e;
          markModelDown(model, e);
          const next = pickModel(cfg, tried);
          if (!next) break;
          tried.add(modelKey(next));
          await setSessionModel(sessionID, next);
          activeModel = next;
          console.log(new Date().toISOString(), 'chat fallback', modelKey(model), '->', modelKey(next));
          model = next;
        }
      }
      throw new Error('ارسال نشد؛ همه مدل‌های آزاد در دسترس نبودند. ' + String(lastErr?.message || '').slice(0, 200));
    }

    if (url.pathname === '/api/chat/unstick' && req.method === 'POST') {
      const sessionID = await ensureSession();
      const r = await oc(`/api/session/${sessionID}/interrupt?resume=true`, { method: 'POST' });
      console.log(new Date().toISOString(), 'chat/unstick manual', sessionID, JSON.stringify(r));
      return send(res, 200, { ok: true, result: r });
    }

    if (url.pathname === '/api/chat/interrupt' && req.method === 'POST') {
      const sessionID = await ensureSession();
      await oc(`/api/session/${sessionID}/interrupt`, { method: 'POST', body: '{}' });
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(new Date().toISOString(), 'api error', url.pathname, String(err.message || err));
    return send(res, 400, { error: String(err.message || err) });
  }
});

const cfg = readCfg();
let port = Number(cfg.port) || 4780;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && port < 4800) {
    port += 1;
    server.listen(port, '127.0.0.1');
  } else {
    console.error(e.message);
    process.exit(1);
  }
});
server.listen(port, '127.0.0.1', () => {
  console.log(`آشپزخانه${BASIC ? ' (نسخهٔ پایه)' : ''}: http://127.0.0.1:${port}`);
});
