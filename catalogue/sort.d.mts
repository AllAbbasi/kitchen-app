import type { InventoryItem } from '../src/types';

export type SortOrder = 'recent' | 'name';
export interface ItemAge { date: string; id: number }

export function productAge(product: { packs: InventoryItem[] }): ItemAge;
export function sortItems<Item>(items: Item[], order: SortOrder, by: {
  locale: string;
  name: (item: Item) => string;
  age: (item: Item) => ItemAge;
}): Item[];
