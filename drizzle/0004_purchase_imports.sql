CREATE TABLE IF NOT EXISTS purchase_imports (
  import_key TEXT NOT NULL PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  attempt TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK (json_valid(result_json))
);
