CREATE TABLE IF NOT EXISTS v2_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  store TEXT NOT NULL,
  category TEXT NOT NULL,
  item TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents <> 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS v2_expenses_date ON v2_expenses(date DESC, id DESC);
