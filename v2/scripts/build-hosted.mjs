import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorker } from './build-worker.mjs';

const frontend = fileURLToPath(new URL('..', import.meta.url));
const site = path.dirname(frontend);
const dist = path.join(site, 'dist');
const project = readFileSync(path.join(site, '.openai/hosting.json'), 'utf8');
const artwork = path.join(site, 'public');

await buildWorker(frontend, dist, Object.fromEntries(
  ['fonts', 'recipe-images', '_catalogue'].map(name => [name, path.join(artwork, name)]),
));

writeFileSync(path.join(dist, 'server/wrangler.json'), JSON.stringify({
  name: 'kitchen-pantry-v2',
  main: './index.js',
  compatibility_date: '2026-05-01',
  assets: { directory: '../client', binding: 'ASSETS', run_worker_first: true },
}, null, 2));
mkdirSync(path.join(dist, '.openai'), { recursive: true });
writeFileSync(path.join(dist, '.openai/hosting.json'), project);
