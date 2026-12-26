import type { DepletedItem, InventoryItem, InventorySection, KitchenState } from '../src/types';
export function finishedItems(state: Pick<KitchenState, 'inventory' | 'depleted'>): DepletedItem[];
export function recentlyStocked(inventory: InventorySection[], today: string): {
  item: InventoryItem;
  section: string;
  date: string;
}[];
