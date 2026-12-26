import type { ProductPrice, ShoppingItem } from '../src/types';

type Prices = Map<string, ProductPrice>;
type Choices = Record<string, string[]>;

export function itemStores(item: ShoppingItem, products: Prices, choices?: Choices): {
  key: string; product?: ProductPrice; chosen: string[]; best: string[]; stores: string[];
};
export function estimateList(items: ShoppingItem[], products: Prices): { count: number; known: number; cents: number };
export function planTrip(items: ShoppingItem[], products: Prices, choices?: Choices, allowed?: string[] | null): {
  trip: { store: string; items: ShoppingItem[] }[];
  anywhere: ShoppingItem[];
};
