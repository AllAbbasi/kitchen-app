import type {KitchenState} from '../src/types';
import type {Dish,Ingredient,Meal} from './menu.mjs';
type StockItem = {grams:number; uncertain:boolean; due:string; todayOnly?:number; expiresToday?:boolean; low?:boolean};
type Stock = Map<string,StockItem>;
export function pantryMatches(state?:KitchenState): Stock;
export function stockFor(stock: Stock, entry:{en:string; fa:string}): StockItem | undefined;
export function featured(stock: Stock): Ingredient[];
export function splitPack(a:Dish, b:Dish, grams:number, people:number, preferred?:number): {
  first:number; second:number; min:number; max:number; left:number; short:number
};
export function extrasFor(dishes:Dish[], people:number, stock:Stock): {
  id:string; en:string; fa:string; need:number; missing:number; check:boolean
}[];
export function bestPair(entry:Ingredient, grams:number, people:number, stock:Stock): number[];
export type Food = {id: string; key: string; en: string; fa: string; unit: 'count' | 'g'};
export type PlanRow = Food & { need: number; missing: number; have: boolean; low: boolean; expiresToday: boolean };
export const ingredients: Food[];
export function selectedStock(ids: string[], pantry?: Stock): Stock;
export function rankMeals(stock: Stock, night?: number): Meal[];
export function planRows(dinners: Meal[], stock: Stock, people: number, firstNight?: number): PlanRow[];
