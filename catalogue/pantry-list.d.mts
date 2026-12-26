import type { InventoryItem, InventorySection } from '../src/types';

export interface PantryProduct {
  key: string;
  name: string;
  low: boolean;
  packs: InventoryItem[];
}

export function groupProducts(items: InventoryItem[]): PantryProduct[];
export function groupShelves(inventory: InventorySection[]): { title: string; products: (PantryProduct & { section: string })[] }[];
export function packQuantities(packs: InventoryItem[]): string;
export function isFoodSection(title: string): boolean;
export function inventoryText(inventory: InventorySection[], options?: {
  title?: string;
  section?: (title: string) => string;
  product?: (name: string) => string;
  bullet?: string; only?: ReadonlySet<string>;
  arrange?: <Product extends PantryProduct>(products: Product[]) => Product[];
}): string;
