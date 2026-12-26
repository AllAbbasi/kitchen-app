ALTER TABLE v2_expenses ADD COLUMN legacy_source TEXT;
--> statement-breakpoint
ALTER TABLE v2_expenses ADD COLUMN legacy_id INTEGER;
--> statement-breakpoint
CREATE UNIQUE INDEX v2_expenses_legacy_id ON v2_expenses (legacy_source, legacy_id);
