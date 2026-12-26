-- Which separate kitchen each linked Telegram chat belongs to. The original home keeps its own telegram_pairing.
CREATE TABLE IF NOT EXISTS telegram_routes (
  chat_id INTEGER PRIMARY KEY,
  household TEXT NOT NULL UNIQUE
);
--> statement-breakpoint
-- Anyone who already had an account keeps the kitchen they have been using.
UPDATE users SET household = 'home' WHERE household IS NULL;
