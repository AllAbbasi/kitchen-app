import type { Purchase } from '../src/types';

export const maxPurchaseItems: number;
export const maxBatchBytes: number;
export function operationBody(purchase: Purchase): string;
export function prepareReceipts(value: unknown, sections: string[], allowMissingDate?: boolean): Purchase[];
