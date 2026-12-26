// Only these files in the separate Vite output may bypass Kitchen sign-in.
export const plannerFiles = new Map([
  ['/plan/', 'index.html'],
  ['/plan/planner.js', 'planner.js'],
  ['/plan/planner.css', 'planner.css'],
  ['/plan/two-dinners.webp', 'two-dinners.webp'],
  ['/plan/Vazirmatn.woff2', 'Vazirmatn.woff2'],
  ['/plan/Vazirmatn-Bold.woff2', 'Vazirmatn-Bold.woff2'],
]);

export const plannerHeaders = {
  'Cache-Control': 'public, no-cache',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; worker-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
