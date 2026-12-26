import { createReadStream, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const packageDir = (name) => path.dirname(require.resolve(`${name}/package.json`));

export function receiptOcrAssets() {
  const tesseract = packageDir('tesseract.js');
  const core = packageDir('tesseract.js-core');
  const files = new Map([
    ['ocr/worker.min.js', path.join(tesseract, 'dist/worker.min.js')],
    ['ocr/worker.min.js.LICENSE.txt', path.join(tesseract, 'dist/worker.min.js.LICENSE.txt')],
    ['ocr/LICENSE-tesseract.txt', path.join(core, 'LICENSE')],
    ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map((variant) => {
      const name = `tesseract-core-${variant}.wasm.js`;
      return [`ocr/core/${name}`, path.join(core, name)];
    }),
    ...['deu', 'fra'].map((language) => {
      const name = `${language}.traineddata.gz`;
      return [`ocr/lang/${name}`, path.join(packageDir(`@tesseract.js-data/${language}`), '4.0.0_best_int', name)];
    }),
  ]);
  return {
    name: 'receipt-ocr-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const relative = request.url?.split('?')[0]?.slice(1);
        const filename = files.get(relative);
        if (!filename || request.method !== 'GET') return next();
        const mime = relative.endsWith('.gz') ? 'application/gzip'
          : relative.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'text/javascript; charset=utf-8';
        response.setHeader('Content-Type', mime);
        createReadStream(filename).on('error', next).pipe(response);
      });
    },
    generateBundle() {
      for (const [fileName, filename] of files) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(filename) });
      }
    },
  };
}
