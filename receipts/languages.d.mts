export type ReceiptLanguage = 'fa' | 'en' | 'fr' | 'de' | 'it';
export const defaultReceiptLanguage: ReceiptLanguage;
export const receiptLanguages: Readonly<Record<ReceiptLanguage, {
  label: string;
  name: string;
}>>;
export function isReceiptLanguage(value: unknown): value is ReceiptLanguage;
export function receiptNameHints(lines: readonly string[], language: ReceiptLanguage): Map<number, string>;
