import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('..', import.meta.url));
const root = path.dirname(frontend);
const destination = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!destination || !existsSync(destination) || !existsSync(path.join(destination, '.git'))) {
  throw new Error('Pass an existing, separate Sites checkout.');
}
const target = realpathSync(destination);
const relative = path.relative(root, target);
if (relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..')) {
  throw new Error('Use a separate checkout outside the kitchen repository.');
}
const hosting = JSON.parse(readFileSync(path.join(frontend, '.openai/hosting.json'), 'utf8'));
const targetHosting = path.join(target, '.openai/hosting.json');
if (existsSync(targetHosting) && JSON.parse(readFileSync(targetHosting, 'utf8')).project_id !== hosting.project_id) {
  throw new Error('The checkout belongs to a different Site.');
}

// Publish only the UI, Worker modules, original artwork and extracted cookbook records.
const copies = [
  'v2/index.html', 'v2/package.json', 'v2/package-lock.json', 'v2/tsconfig.json', 'v2/vite.config.ts',
  'v2/public', 'v2/src', 'v2/worker', 'v2/catalogue', 'v2/receipts', 'v2/server/validation.mjs', 'v2/expenses/ledger.mjs',
  'v2/expenses/worker.mjs', 'v2/expenses/prices.mjs', 'v2/expenses/shopping-trip.mjs', 'v2/expenses/shopping-trip.d.mts', 'v2/purchases',
  'v2/pair', 'v2/plan',
  'v2/scripts/build-hosted.mjs', 'v2/scripts/build-worker.mjs', 'v2/scripts/planner-assets.mjs', 'v2/scripts/build-planner.mjs',
  'lib/categorize.mjs', 'lib/date.mjs', 'public/fonts', 'public/recipe-images',
];
if (existsSync(path.join(root, 'v2/household'))) copies.push('v2/household');
if (existsSync(path.join(root, 'v2/expenses/prices.d.mts'))) copies.push('v2/expenses/prices.d.mts');
for (const relativePath of copies) {
  const to = path.join(target, relativePath);
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(path.join(root, relativePath), to, { recursive: true });
}
cpSync(path.join(frontend, 'drizzle'), path.join(target, 'drizzle'), { recursive: true });
mkdirSync(path.dirname(targetHosting), { recursive: true });
writeFileSync(targetHosting, JSON.stringify(hosting, null, 2) + '\n');
writeFileSync(path.join(target, '.gitignore'), 'dist/\nnode_modules/\n');
writeFileSync(path.join(target, 'package.json'), JSON.stringify({
  name: 'kitchen-pantry-site',
  private: true,
  type: 'module',
  scripts: { build: 'npm --prefix v2 ci && npm --prefix v2 run check && node v2/scripts/build-hosted.mjs' },
}, null, 2) + '\n');
execFileSync(process.execPath, [
  path.join(frontend, 'scripts/export-catalogue.mjs'),
  path.join(root, 'data/kitchen-repo.db'),
  path.join(target, 'public/_catalogue'),
], { stdio: 'inherit' });
