export const receiptOcrWorkerEntry = 'assets/receipt-ocr-worker-[hash].js';

const pagePolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'";
const readerPolicy = "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'";

export function contentSecurityPolicy(pathname) {
  // The OpenCV runtime runs in a dedicated browser worker with its own policy.
  return /^\/assets\/receipt-ocr-worker-[\w-]+\.js$/.test(pathname) ? readerPolicy : pagePolicy;
}

export function immutableAsset(pathname) {
  return /^\/assets\/.+-[\w-]{8}\.(?:js|css|wasm)$/.test(pathname) ||
    /^\/ocr\/paddle-v5-latin\/[^/]+\.tar$/.test(pathname);
}
