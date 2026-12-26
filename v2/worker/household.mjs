import { ApiError } from '../server/validation.mjs';
import { api, failure, readJson } from './api.mjs';
import { pairedOwner, readerRequest } from './telegram-inbox.mjs';
import { resumeScans } from './telegram-media.mjs';
import { telegramApi, telegramWebhook } from './telegram.mjs';

// Only the Worker sets these on what it passes to a household, over anything the sender put there.
const kindHeader = 'X-Kitchen-Kind';
const nameHeader = 'X-Kitchen-Home';
export const chatHeader = 'X-Kitchen-Chat';
export const householdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// The tables one household needs, as the D1 migrations leave them.
const schema = [
  `CREATE TABLE IF NOT EXISTS kitchen_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL CHECK (revision >= 0),
    payload TEXT NOT NULL CHECK (json_valid(payload)))`,
  `CREATE TABLE IF NOT EXISTS v2_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    store TEXT NOT NULL,
    category TEXT NOT NULL,
    item TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents <> 0),
    legacy_source TEXT,
    legacy_id INTEGER)`,
  'CREATE INDEX IF NOT EXISTS v2_expenses_date ON v2_expenses(date DESC, id DESC)',
  'CREATE TABLE IF NOT EXISTS recipe_favorites (recipe_id TEXT PRIMARY KEY)',
  `CREATE TABLE IF NOT EXISTS recipe_cooking_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, recipe_id TEXT NOT NULL, cooked_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS purchase_imports (
    import_key TEXT NOT NULL PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    attempt TEXT NOT NULL,
    result_json TEXT NOT NULL CHECK (json_valid(result_json)))`,
  `CREATE TABLE IF NOT EXISTS monthly_budgets (
    month TEXT PRIMARY KEY NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(month, 6, 2) BETWEEN '01' AND '12'),
    limit_cents INTEGER NOT NULL CHECK (typeof(limit_cents) = 'integer' AND limit_cents BETWEEN 1 AND 100000000))`,
  `CREATE TABLE IF NOT EXISTS item_pictures (
    name TEXT PRIMARY KEY NOT NULL, picture TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS household_info (
    id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL)`,
  // The person's own Telegram link and what waits for them there.
  `CREATE TABLE IF NOT EXISTS telegram_pairing (
    id INTEGER PRIMARY KEY CHECK(id = 1), chat_id INTEGER, code_hash TEXT, expires_at INTEGER,
    CHECK(chat_id IS NULL OR (code_hash IS NULL AND expires_at IS NULL)))`,
  `CREATE TABLE IF NOT EXISTS telegram_receipts (
    id TEXT PRIMARY KEY NOT NULL, chat_id INTEGER NOT NULL, file_id TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS telegram_finish_intents (
    owner_id INTEGER PRIMARY KEY, token TEXT NOT NULL, message_id INTEGER NOT NULL, revision INTEGER NOT NULL,
    choices_json TEXT NOT NULL CHECK(json_valid(choices_json)), expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS telegram_drafts (
    id TEXT PRIMARY KEY NOT NULL REFERENCES telegram_receipts(id) ON DELETE CASCADE,
    revision TEXT UNIQUE NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
    prompt TEXT UNIQUE, field TEXT, prompt_until INTEGER, saving_until INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS telegram_waiting (
    owner_id INTEGER PRIMARY KEY, action TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS telegram_actions (
    owner_id INTEGER PRIMARY KEY, revision INTEGER NOT NULL,
    undo_json TEXT NOT NULL CHECK(json_valid(undo_json)), expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS telegram_scans (
    id TEXT PRIMARY KEY REFERENCES telegram_receipts(id) ON DELETE CASCADE,
    token TEXT UNIQUE, lease_until INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
    language TEXT NOT NULL DEFAULT 'fa' CHECK(language IN ('fa', 'en')),
    audio_file_id TEXT, audio_message_id INTEGER,
    audio_destination TEXT CHECK (audio_destination IN ('auto', 'pantry', 'shopping')),
    purpose TEXT)`,
  `CREATE TABLE IF NOT EXISTS telegram_settings (
    owner_id INTEGER PRIMARY KEY, language TEXT NOT NULL CHECK(language IN ('fa', 'en')))`,
  `CREATE TABLE IF NOT EXISTS telegram_voice_status (
    owner_id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL, stage TEXT NOT NULL, attempt INTEGER NOT NULL,
    reply_sent INTEGER NOT NULL DEFAULT 0 CHECK(reply_sent IN (0, 1)),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()))`,
];

// The part of the D1 interface the kitchen uses, over this object's own database.
function database(storage) {
  const run = (query, args) => {
    const results = storage.sql.exec(query, ...args).toArray();
    const meta = storage.sql.exec('SELECT changes() AS changes, last_insert_rowid() AS last_row_id').one();
    return { results, meta };
  };
  const statement = (query, args = []) => ({
    bind: (...values) => statement(query, values),
    run: async () => run(query, args),
    all: async () => run(query, args),
    first: async () => run(query, args).results[0] ?? null,
    now: () => run(query, args),
  });
  return {
    prepare: (query) => statement(query),
    batch: async (statements) => storage.transactionSync(() => statements.map((item) => item.now())),
  };
}

// A separate database for every new person. Nothing in here can reach the original home's D1 data.
export class Household {
  constructor(state, env) {
    state.storage.transactionSync(() => { for (const query of schema) state.storage.sql.exec(query); });
    this.storage = state.storage;
    this.ctx = { waitUntil: (promise) => state.waitUntil?.(promise) };
    // The shared bot, but never the original home's pinned chat.
    this.env = {
      AI: env.AI, ASSETS: env.ASSETS, BROWSER: env.BROWSER, DB: database(state.storage),
      KITCHEN_STANDALONE: env.KITCHEN_STANDALONE, KITCHEN_ORIGIN: env.KITCHEN_ORIGIN,
      KITCHEN_TELEGRAM_BOT_TOKEN: env.KITCHEN_TELEGRAM_BOT_TOKEN,
      KITCHEN_TELEGRAM_BOT_USERNAME: env.KITCHEN_TELEGRAM_BOT_USERNAME,
      KITCHEN_TELEGRAM_WEBHOOK_SECRET: env.KITCHEN_TELEGRAM_WEBHOOK_SECRET,
    };
    this.env.KITCHEN_HOUSEHOLD = state.storage.sql.exec('SELECT name FROM household_info').toArray()[0]?.name;
  }

  remember(name) {
    if (!name || name === this.env.KITCHEN_HOUSEHOLD) return;
    this.storage.sql.exec('INSERT OR REPLACE INTO household_info (id, name) VALUES (1, ?)', name);
    this.env.KITCHEN_HOUSEHOLD = name;
  }

  // A photo or voice note that was not finished is picked up again shortly.
  async schedule() {
    if (this.storage.setAlarm && await this.env.DB.prepare('SELECT 1 FROM telegram_scans LIMIT 1').first()) {
      await this.storage.setAlarm(Date.now() + 90_000);
    }
  }

  async alarm() {
    await resumeScans(this.env);
    await this.schedule();
  }

  async fetch(request) {
    const url = new URL(request.url);
    try {
      this.remember(request.headers.get(nameHeader));
      const kind = request.headers.get(kindHeader);
      // A photo reader has not signed in, so it gets the one pending photo its token names and nothing else.
      if (kind === 'reader') return await readerRequest(request, this.env, url) ?? new Response(null, { status: 404 });
      if (kind === 'webhook') {
        const response = await telegramWebhook(request, this.env, () => readJson(request, url), this.ctx);
        await this.schedule();
        const headers = new Headers(response.headers);
        const chat = await pairedOwner(this.env.DB);
        if (chat) headers.set(chatHeader, String(chat));
        return new Response(response.body, { status: response.status, headers });
      }
      if (kind !== 'user') return new Response(null, { status: 404 });
      if (url.pathname === '/api/telegram' || url.pathname.startsWith('/api/telegram/')) {
        return await telegramApi(request, this.env, url, () => readJson(request, url));
      }
      return await api(request, this.env, url);
    } catch (error) {
      return failure(error);
    }
  }
}

export function askHousehold(env, name, kind, request) {
  const passed = new Request(request);
  passed.headers.set(kindHeader, kind);
  passed.headers.set(nameHeader, name);
  return env.HOUSEHOLDS.get(env.HOUSEHOLDS.idFromName(name)).fetch(passed);
}

export async function householdApi(request, env, url, user) {
  // Never fall back to somebody else's data.
  if (!householdPattern.test(user.household ?? '') || !env.HOUSEHOLDS) throw new ApiError(503, 'آشپزخانهٔ این حساب آماده نیست.');
  const response = await askHousehold(env, user.household, 'user', request);
  if (url.pathname === '/api/telegram/unlink' && request.method === 'POST' && response.ok) {
    await env.DB.prepare('DELETE FROM telegram_routes WHERE household = ?').bind(user.household).run();
  }
  return response;
}
