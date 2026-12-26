-- 'home' is the original kitchen in this database. Any other value names a separate one.
-- A missing value opens no kitchen at all.
ALTER TABLE users ADD COLUMN household TEXT;
--> statement-breakpoint
ALTER TABLE invites ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Strangers can create an account only while an admin has this switched on.
CREATE TABLE IF NOT EXISTS account_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  signup INTEGER NOT NULL DEFAULT 0 CHECK(signup IN (0, 1))
);
