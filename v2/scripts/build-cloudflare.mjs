import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildWorker } from './build-worker.mjs';
import { buildPlanner } from './build-planner.mjs';
import { createStarterDatabase } from './starter-cookbook.mjs';

const { values } = parseArgs({ options: {
  origin: { type: 'string' },
  'account-id': { type: 'string' },
  'database-id': { type: 'string' },
  name: { type: 'string', default: 'kitchen-receipt-trial' },
  'allow-starter-cookbook': { type: 'boolean', default: false },
} });
const account = values['account-id'];
const database = values['database-id'];
const { name, origin } = values;
if (origin && (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin) || !origin.startsWith('https://' + name + '.'))) {
  throw new Error('Supply the HTTPS origin of this Worker.');
}
if (!/^[a-z][a-z0-9-]{1,60}[a-z0-9]$/.test(name)) throw new Error('Use a valid Workers name for the trial.');
if ((account && !/^[a-f0-9]{32}$/i.test(account)) ||
    (database && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database)) ||
    Boolean(account) !== Boolean(database)) {
  throw new Error('Supply both the selected Cloudflare account ID and the D1 database ID, or omit both for a local build.');
}

const frontend = fileURLToPath(new URL('..', import.meta.url));
const repo = path.dirname(frontend);
const dist = path.join(frontend, 'dist-cloudflare');
const cookbook = path.join(repo, 'data/kitchen-repo.db');
const images = path.join(repo, 'public/recipe-images');
const ownCookbook = existsSync(cookbook);
// The full cookbook and its photos are not in git. Never replace a deployed
// cookbook with the starter one just because this checkout lacks them.
if (database && !values['allow-starter-cookbook'] && !(ownCookbook && existsSync(images))) {
  throw new Error('data/kitchen-repo.db or public/recipe-images is missing. Copy your cookbook here, ' +
    'or pass --allow-starter-cookbook to deploy with only the starter recipes.');
}
const catalogue = mkdtempSync(path.join(os.tmpdir(), 'kitchen-trial-cookbook-'));
const starter = mkdtempSync(path.join(os.tmpdir(), 'kitchen-starter-cookbook-'));
try {
  const source = ownCookbook ? cookbook : path.join(starter, 'starter.db');
  if (!ownCookbook) createStarterDatabase(source);
  execFileSync(process.execPath, [path.join(frontend, 'scripts/export-catalogue.mjs'), source, catalogue],
    { stdio: 'inherit' });
  await buildWorker(frontend, dist, {
    fonts: path.join(repo, 'public/fonts'),
    ...(existsSync(images) && { 'recipe-images': images }),
    _catalogue: catalogue,
  });
  await buildPlanner(frontend, path.join(dist, 'client'));
} finally {
  rmSync(catalogue, { force: true, recursive: true });
  rmSync(starter, { force: true, recursive: true });
}
const config = {
  name,
  main: './server/index.js',
  compatibility_date: '2026-05-01',
  workers_dev: Boolean(account),
  preview_urls: false,
  ...(account ? { account_id: account } : {}),
  assets: { directory: './client', binding: 'ASSETS', run_worker_first: true },
  vars: { KITCHEN_STANDALONE: '1', ...(origin ? { KITCHEN_ORIGIN: origin } : {}) },
  browser: { binding: 'BROWSER' },
  ai: { binding: 'AI' },
  ...(origin ? { triggers: { crons: ['*/2 * * * *'] } } : {}),
  // One database per separately invited person.
  durable_objects: { bindings: [{ name: 'HOUSEHOLDS', class_name: 'Household' }] },
  migrations: [{ tag: 'households-v1', new_sqlite_classes: ['Household'] }],
  d1_databases: [{
    binding: 'DB',
    database_name: name,
    database_id: database || '00000000-0000-4000-8000-000000000000',
    migrations_dir: '../drizzle',
  }],
};
writeFileSync(path.join(dist, 'wrangler.json'), JSON.stringify(config, null, 2) + '\n');
console.log(`Cloudflare configuration prepared in ${path.join(dist, 'wrangler.json')}.`);
