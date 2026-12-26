// Asks the server which emoji suits each product name, a screenful at a time.
import { useEffect, useSyncExternalStore } from 'react';
import { request } from './api';

const chosen = new Map<string, string>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let timer = 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function send() {
  timer = 0;
  const names = [...waiting].slice(0, 40);
  for (const name of names) waiting.delete(name);
  if (waiting.size) timer = window.setTimeout(send, 0);
  // A name without an answer keeps its built-in picture until the next visit.
  const answers = await request<{ pictures: Record<string, string> }>('/api/pictures', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names }),
  }).then(result => result.pictures, () => ({} as Record<string, string>));
  for (const name of names) chosen.set(name, answers[name] ?? '');
  for (const listener of listeners) listener();
}

export function useChosenPicture(name: string) {
  useEffect(() => {
    if (!name || chosen.has(name)) return;
    waiting.add(name);
    timer ||= window.setTimeout(send, 60);
  }, [name]);
  return useSyncExternalStore(subscribe, () => chosen.get(name));
}
