import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';

export async function buildWorker(frontend, dist, assets) {
  const client = path.join(dist, 'client');
  const scanner = path.join(frontend, 'src/telegram-scanner.ts');
  const rollupOptions = existsSync(scanner) ? {
    input: { index: path.join(frontend, 'index.html'), 'telegram-scanner': scanner },
    output: { entryFileNames: chunk => chunk.name === 'telegram-scanner'
      ? 'assets/telegram-scanner.js' : 'assets/[name]-[hash].js' },
  } : undefined;
  await build({ root: frontend, build: { outDir: client, emptyOutDir: true, rollupOptions } });
  for (const [name, source] of Object.entries(assets)) {
    if (!existsSync(source)) throw new Error(`Hosted asset directory is missing: ${source}`);
    cpSync(source, path.join(client, name), { recursive: true });
  }

  await build({
    root: frontend,
    configFile: false,
    publicDir: false,
    build: {
      outDir: path.join(dist, 'server'),
      emptyOutDir: true,
      target: 'es2022',
      lib: { entry: path.join(frontend, 'worker/index.mjs'), formats: ['es'], fileName: () => 'index.js' },
    },
  });
}
