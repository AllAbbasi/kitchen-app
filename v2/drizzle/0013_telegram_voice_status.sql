CREATE TABLE IF NOT EXISTS telegram_voice_status (
  owner_id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL,
  stage TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  reply_sent INTEGER NOT NULL DEFAULT 0 CHECK(reply_sent IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
