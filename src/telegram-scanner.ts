import { photoReceiptText } from './receipt-ocr';

// Isolated Browser Run page. Never evaluate receipt text as HTML or code.
async function scan() {
  const signal = AbortSignal.timeout(24_000);
  const response = await fetch('/api/telegram/reader-photo', { signal, cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error('Photo unavailable');
  const photo = new File([await response.blob()], 'receipt.jpg', { type: 'image/jpeg' });
  return photoReceiptText(photo, signal, () => {});
}

void scan().catch(() => '').then(text => {
  const output = document.createElement('pre');
  output.id = 'scan-done';
  output.textContent = encodeURIComponent(text) || '-';
  document.body.replaceChildren(output);
});
