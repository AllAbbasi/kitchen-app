CREATE TABLE IF NOT EXISTS telegram_pairing (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  chat_id INTEGER,
  code_hash TEXT,
  expires_at INTEGER,
  CHECK(chat_id IS NULL OR (code_hash IS NULL AND expires_at IS NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS telegram_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id INTEGER NOT NULL,
  file_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS telegram_finish_intents (
  owner_id INTEGER PRIMARY KEY,
  token TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  choices_json TEXT NOT NULL CHECK(json_valid(choices_json)),
  expires_at INTEGER NOT NULL
);
