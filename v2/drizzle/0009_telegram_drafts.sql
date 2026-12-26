CREATE TABLE IF NOT EXISTS telegram_drafts (
  id TEXT PRIMARY KEY NOT NULL REFERENCES telegram_receipts(id) ON DELETE CASCADE,
  revision TEXT UNIQUE NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  prompt TEXT UNIQUE,
  field TEXT,
  prompt_until INTEGER,
  saving_until INTEGER NOT NULL DEFAULT 0
);
