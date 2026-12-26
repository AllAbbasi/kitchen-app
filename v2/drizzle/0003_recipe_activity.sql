CREATE TABLE IF NOT EXISTS recipe_favorites (
  recipe_id TEXT PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS recipe_cooking_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id TEXT NOT NULL,
  cooked_at TEXT NOT NULL
);
