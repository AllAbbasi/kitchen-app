import type { ReceiptDraft } from '../src/types';

export function extractReceipt(payload: { text: string; language?: string }): ReceiptDraft;
