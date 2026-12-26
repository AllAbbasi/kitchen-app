import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { receiptOcrAssets } from './receipts/ocr-assets.mjs';
import { receiptOcrWorkerEntry } from './receipts/ocr-headers.mjs';

const backend = `http://127.0.0.1:${process.env.KITCHEN_V2_PORT || '4781'}`;

export default defineConfig({
  plugins: [react(), receiptOcrAssets()],
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' }] },
  worker: {
    format: 'es',
    rolldownOptions: { output: { entryFileNames: receiptOcrWorkerEntry } },
  },
  server: {
    proxy: {
      '/api': backend,
      '/fonts': backend,
      '/recipe-images': backend,
    },
  },
});
