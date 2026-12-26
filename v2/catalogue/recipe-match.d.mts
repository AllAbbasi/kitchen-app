import type { InventorySection } from '../src/types';

export type Role = 'main' | 'secondary' | 'staple';
export interface ParsedIngredient {
  name: string;
  alternatives: string[];
  kind: string;
  optional: boolean;
  topping: boolean;
  size: 'big' | 'small' | '';
}
export interface RankedRecipe<T> {
  recipe: T;
  mains: { have: string[]; missing: string[] };
  missing: string[];
  uses: { name: string; days: number } | null;
}
export function parseIngredient(line: string): ParsedIngredient[];
export function classifyRecipe(title: string, lines: string[]): { name: string; alternatives: string[]; kind: string; role: Role; optional: boolean }[];
export function indexIngredients(title: string, lines: string[]): string[];
export function rankRecipes<T extends { name: string; kind?: string; category?: string; time?: number | null; ingredients?: string[] }>(
  recipes: T[], inventory: InventorySection[], today: string,
): RankedRecipe<T>[];
