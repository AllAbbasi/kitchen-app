ALTER TABLE telegram_scans ADD COLUMN audio_file_id TEXT;
--> statement-breakpoint
ALTER TABLE telegram_scans ADD COLUMN audio_message_id INTEGER;
--> statement-breakpoint
ALTER TABLE telegram_scans ADD COLUMN audio_destination TEXT
  CHECK (audio_destination IN ('auto', 'pantry', 'shopping'));
