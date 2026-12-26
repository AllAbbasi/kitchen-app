export type Dish = { id:string; fa:string; en:string; minutes:number; min:number; ideal:number; max:number;
  extras:[string,string,string,number][]; steps:[string,string][] };
export type Ingredient = { id:string; fa:string; en:string; pack:number; dishes:Dish[] };
export const menu: Ingredient[];
export type Meal = Pick<Dish, 'id' | 'fa' | 'en' | 'minutes' | 'steps'> & { ingredients: Dish['extras'] };
export const quickMeals: Meal[];
