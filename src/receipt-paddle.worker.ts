import { PaddleOCR } from '@paddleocr/paddleocr-js';
import cvModule from '@techstark/opencv-js';
import { redactReceipt } from '../receipts/text.mjs';

type Region = { poly: [number, number][]; text: string };
export type ReaderMessage =
  | { type: 'progress'; value: number }
  | { type: 'text'; text: string }
  | { type: 'error' };

const modelPath = '/ocr/paddle-v5-latin';
const detector = 'PP-OCRv5_mobile_det';
const recognizer = 'latin_PP-OCRv5_mobile_rec';

function modelAsset(name: string) {
  return { url: new URL(`${modelPath}/${name}.tar`, self.location.origin).href };
}

function median(values: number[]) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function receiptRows(regions: Region[]) {
  const cells = regions.flatMap(({ poly, text }) => {
    if (poly.length < 4 || !text.trim()) return [];
    const xs = poly.map(([x]) => x);
    const ys = poly.map(([, y]) => y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const width = Math.max(...xs) - left;
    const height = Math.max(...ys) - top;
    const [[x1, y1], [x2, y2]] = poly;
    const slope = (y2 - y1) / (x2 - x1);
    return width > 0 && height > 0
      ? [{ left, width, height, y: top + height / 2, slope, text: text.trim() }]
      : [];
  });
  if (!cells.length) return '';
  const slope = median(cells
    .filter(cell => cell.width > 3 * cell.height && Math.abs(cell.slope) < .35)
    .map(cell => cell.slope)) || 0;
  const height = median(cells.map(cell => cell.height));
  for (const cell of cells) cell.y -= (cell.left + cell.width / 2) * slope;
  const rows: { y: number; cells: typeof cells }[] = [];
  for (const cell of cells.sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - cell.y) <= height * .58) {
      row.y = (row.y * row.cells.length + cell.y) / (row.cells.length + 1);
      row.cells.push(cell);
    } else {
      rows.push({ y: cell.y, cells: [cell] });
    }
  }
  return rows.map(({ cells }) => cells.sort((a, b) => a.left - b.left)
    .map(cell => cell.text).join('\t')).join('\n');
}

async function imagePixels(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image rendering is unavailable');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

function send(message: ReaderMessage) {
  self.postMessage(message);
}

async function scan(file: File) {
  try {
    send({ type: 'progress', value: .12 });
    const reader = await PaddleOCR.create({
      textDetectionModelName: detector,
      textDetectionModelAsset: modelAsset(detector),
      textRecognitionModelName: recognizer,
      textRecognitionModelAsset: modelAsset(recognizer),
      textRecognitionBatchSize: 6,
      ortOptions: { backend: 'wasm', numThreads: 1 },
    });
    let text: string;
    try {
      send({ type: 'progress', value: .4 });
      const cv = cvModule instanceof Promise ? await cvModule : cvModule;
      const image = cv.matFromImageData(await imagePixels(file));
      try {
        const [result] = await reader.predict(image, {
          textDetLimitSideLen: 768,
          textDetLimitType: 'min',
          textDetMaxSideLimit: 1920,
          textRecScoreThresh: .35,
        });
        text = redactReceipt(receiptRows(result.items)).join('\n');
      } finally {
        image.delete();
      }
    } finally {
      await reader.dispose();
    }
    send({ type: 'text', text });
  } catch {
    send({ type: 'error' });
  }
}

self.addEventListener('message', (event: MessageEvent<File>) => { void scan(event.data); }, { once: true });
