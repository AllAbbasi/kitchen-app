import { message, t } from './language';
import type { KitchenState, Operation } from './types';

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(data?.error ? message(data.error) : t('ارتباط با آشپزخانه برقرار نشد. دوباره تلاش کنید.', 'Cannot reach the kitchen. Try again.'));
  }
  return data as T;
}

export function getKitchen(signal?: AbortSignal) {
  return request<KitchenState>('/api/state', { signal });
}

export function runOperation(payload: Operation) {
  return request<{ ok: true; result: { needsCategory?: boolean; finished?: boolean } | null }>('/api/op', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
