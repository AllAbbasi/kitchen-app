CREATE TABLE IF NOT EXISTS telegram_scans (
  id TEXT PRIMARY KEY REFERENCES telegram_receipts(id) ON DELETE CASCADE,
  token TEXT UNIQUE,
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL DEFAULT 'fa' CHECK(language IN ('fa', 'en'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS telegram_settings (
  owner_id INTEGER PRIMARY KEY,
  language TEXT NOT NULL CHECK(language IN ('fa', 'en'))
);
