import { finalTotalLine, moneyAmounts, printedDate, redactReceipt } from '../receipts/text.mjs';
import type { ReaderMessage } from './receipt-paddle.worker';

type Word = { x: number; y: number; width: number; height: number; value: string };

const amountSummary = /\b(?:total|rabais|[ée]conomi\w*|remise|rabatt|tva|mwst|vat|eft)\b/iu;

export function receiptLines(tsv: string | null, fallback: string) {
  if (!tsv) return fallback.trim();
  const words: Word[] = [];
  for (const line of tsv.split(/\r?\n/)) {
    const columns = line.split('\t');
    if (columns[0] !== '5') continue;
    const [x, top, width, height] = columns.slice(6, 10).map(Number);
    const value = columns.slice(11).join(' ').trim();
    if (value && height > 0 && [x, top, width, height].every(Number.isFinite)) {
      words.push({ x, y: top + height / 2, width, height, value });
    }
  }
  if (!words.length) return fallback.trim();
  const heights = words.map(word => word.height).sort((left, right) => left - right);
  const typeSize = heights[Math.floor(heights.length / 2)];
  const rows: { y: number; words: Word[] }[] = [];
  for (const word of words.sort((left, right) => left.y - right.y || left.x - right.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - word.y) <= typeSize * .55) {
      row.y = (row.y * row.words.length + word.y) / (row.words.length + 1);
      row.words.push(word);
    } else rows.push({ y: word.y, words: [word] });
  }
  return rows.map(row => {
    const sorted = row.words.sort((left, right) => left.x - right.x);
    return sorted.map((word, index) => {
      const previous = sorted[index - 1];
      const gap = previous ? word.x - previous.x - previous.width : 0;
      return (index ? gap > typeSize * 1.2 ? '\t' : ' ' : '') + word.value;
    }).join('');
  }).join('\n');
}

function receiptEvidence(text: string, languageText: string, confidence: number) {
  const lines = redactReceipt(text);
  const totalLine = lines.find(line => finalTotalLine(line) && moneyAmounts(line).length === 1);
  const prices = lines.flatMap((line, index) => {
    if (finalTotalLine(line) || amountSummary.test(line)) return [];
    const previous = lines[index - 1] ?? '';
    const price = moneyAmounts(line).at(-1);
    const attached = /\p{L}{3}/u.test(line) || (/\p{L}{3}/u.test(previous) && !moneyAmounts(previous).length);
    return price !== undefined && attached ? [price] : [];
  });
  const total = totalLine ? moneyAmounts(totalLine)[0] : null;
  const balanced = prices.length > 0 && total !== null && prices.reduce((sum, price) => sum + price, 0) === total;
  return {
    lines, totalLine, total, balanced,
    date: printedDate(`${text}\n${languageText}`),
    score: prices.length * 5 + (totalLine ? 1 : 0) + confidence / 100,
  };
}

function drawSection(
  context: CanvasRenderingContext2D,
  image: ImageBitmap,
  scale: number,
  { left, right, top = 0 }: { left: number; right: number; top?: number },
) {
  const x = Math.round(image.width * left);
  const y = Math.round(image.height * top);
  const width = Math.round(image.width * (1 - right)) - x;
  const height = image.height - y;
  const { canvas } = context;
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
}

async function readTesseractReceipt(file: File, signal: AbortSignal, progress: (value: number) => void) {
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  signal.throwIfAborted();
  const image = await createImageBitmap(file);
  const passes = [
    { left: 0, right: 0, rotateAuto: false },
    { left: .06, right: .06, rotateAuto: false },
    { left: .07, right: .08, rotateAuto: true },
  ];
  try {
    signal.throwIfAborted();
    let pass = 0;
    const worker = await createWorker(['fra', 'deu'], OEM.LSTM_ONLY, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr/core',
      langPath: '/ocr/lang',
      workerBlobURL: false,
      logger(message) {
        if (!signal.aborted && pass < passes.length && message.status === 'recognizing text') {
          progress((pass + message.progress) / passes.length);
        }
      },
    });
    let stopped = false;
    function stop() {
      if (stopped) return;
      stopped = true;
      void worker.terminate();
    }
    signal.addEventListener('abort', stop, { once: true });
    try {
      signal.throwIfAborted();
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1', user_defined_dpi: '300',
      });
      const scale = Math.min(2, Math.max(1, 2000 / image.height), 3600 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image rendering is unavailable');
      const readings: ReturnType<typeof receiptEvidence>[] = [];
      for (const [index, area] of passes.entries()) {
        pass = index;
        drawSection(context, image, scale, area);
        const { data } = await worker.recognize(canvas, { rotateAuto: area.rotateAuto }, { text: true, tsv: true });
        signal.throwIfAborted();
        const reading = receiptEvidence(receiptLines(data.tsv, data.text), data.text, data.confidence);
        readings.push(reading);
        if (reading.balanced) break;
      }
      const best = readings.find(reading => reading.balanced) ?? readings.sort((a, b) => b.score - a.score)[0];
      const totals = new Set(readings.map(reading => reading.total).filter(value => value !== null));
      const dates = new Set(readings.map(reading => reading.date).filter(value => value !== null));
      if (!dates.size && best.score >= 5) {
        pass = passes.length;
        drawSection(context, image, Math.min(scale, 1.5), { left: .06, right: .06, top: .55 });
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
        const { data } = await worker.recognize(canvas, {}, { text: true });
        signal.throwIfAborted();
        const date = printedDate(data.text);
        if (date) dates.add(date);
      }
      const text = best.lines.filter(line => !/^Date \d{4}-\d{2}-\d{2}$/.test(line));
      if (!best.totalLine && totals.size === 1) {
        const additionalTotal = readings.find(reading => reading.totalLine)?.totalLine;
        if (additionalTotal) text.push(additionalTotal);
      }
      if (dates.size === 1) text.push(`Date ${[...dates][0]}`);
      progress(1);
      return text.join('\n');
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
    }
  } finally {
    image.close();
  }
}

async function readPaddleReceipt(file: File, signal: AbortSignal, progress: (value: number) => void) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./receipt-paddle.worker.ts', import.meta.url), { type: 'module' });
  let cancel = () => {};
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      const failed = () => reject(new Error('PaddleOCR could not read this photo'));
      timeout = setTimeout(failed, 65_000);
      worker.onmessage = ({ data }: MessageEvent<ReaderMessage>) => {
        if (data.type === 'progress') progress(data.value);
        if (data.type === 'text') resolve(data.text);
        if (data.type === 'error') failed();
      };
      worker.onerror = failed;
      worker.onmessageerror = failed;
      worker.postMessage(file);
    });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
    worker.terminate();
  }
}

export async function photoReceiptText(file: File, signal: AbortSignal, progress: (value: number) => void) {
  try {
    const text = await readPaddleReceipt(file, signal, progress);
    if (text.split('\n').length >= 2) {
      progress(1);
      return text;
    }
  } catch {
    signal.throwIfAborted();
  }
  progress(0);
  return readTesseractReceipt(file, signal, progress);
}
