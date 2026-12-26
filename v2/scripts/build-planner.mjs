import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { plannerFiles } from './planner-assets.mjs';

export async function buildPlanner(frontend, client) {
  const fonts = path.resolve(frontend, '../public/fonts');
  const output = path.join(client, 'plan');
  await build({
    root: path.join(frontend, 'plan'),
    configFile: false,
    publicDir: false,
    base: './',
    plugins: [react()],
    resolve: { alias: [{ find: /^\.\/(Vazirmatn(?:-Bold)?\.woff2)$/, replacement: fonts + '/$1' }] },
    build: {
      outDir: output,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      modulePreload: false,
      rolldownOptions: {
        output: {
          entryFileNames: 'planner.js',
          assetFileNames: asset => asset.names.some(name => name.endsWith('.css')) ? 'planner.css' : '[name][extname]',
        },
      },
    },
  });
  const emitted = readdirSync(output).sort();
  if (emitted.join('\n') !== [...plannerFiles.values()].sort().join('\n')) {
    throw new Error('Planner assets do not match the public allowlist. Found ' + emitted.join(', '));
  }
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const frontend = fileURLToPath(new URL('..', import.meta.url));
  await buildPlanner(frontend, path.join(frontend, 'dist'));
}
