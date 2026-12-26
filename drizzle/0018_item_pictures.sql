-- The emoji the model chose for a product name, so each name is asked about once.
CREATE TABLE IF NOT EXISTS item_pictures (
  name TEXT PRIMARY KEY NOT NULL,
  picture TEXT NOT NULL
);
