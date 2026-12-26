-- What the bot last asked for, so an answer needs no reply gesture and the menu keyboard stays put.
CREATE TABLE IF NOT EXISTS telegram_waiting (
  owner_id INTEGER PRIMARY KEY,
  action TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
