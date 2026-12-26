// Create a consistent SQLite snapshot while the app is running.
// Usage: node bin/snapshot.mjs [output path]
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '..');
const src = process.env.KITCHEN_DB || path.join(root, 'data', 'kitchen.db');
const arg = process.argv[2] || `backups/kitchen-${new Date().toISOString().slice(0, 10)}-snapshot.db`;
const out = path.resolve(root, arg);

if (!fs.existsSync(src)) {
  console.error(`database not found: ${src}`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(out), { recursive: true });

const db = new DatabaseSync(src);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();

const check = new DatabaseSync(out, { readOnly: true });
const integrity = check.prepare('PRAGMA integrity_check').get();
check.close();
if (!integrity || integrity.integrity_check !== 'ok') {
  console.error(`snapshot failed integrity check: ${JSON.stringify(integrity)}`);
  process.exit(1);
}
console.log(out);
