export function identifyProduct(value: string): { name: string; details: string };
export function productKey(value: string): string;
export function mergeDetails(...parts: (string | null | undefined | string[])[]): string;
