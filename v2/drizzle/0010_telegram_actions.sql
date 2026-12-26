CREATE TABLE IF NOT EXISTS telegram_actions (
  owner_id INTEGER PRIMARY KEY,
  revision INTEGER NOT NULL,
  undo_json TEXT NOT NULL CHECK(json_valid(undo_json)),
  expires_at INTEGER NOT NULL
);
