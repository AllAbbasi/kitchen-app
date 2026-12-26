export type ItemProperties = Record<string, string | number | boolean | null | undefined>;

export interface InventoryItem {
  id: number;
  name: string;
  details: string;
  priceCents: number | null;
  purchasedOn: string | null;
  props: ItemProperties;
  low: boolean;
}

export interface InventorySection {
  title: string;
  items: InventoryItem[];
}

export interface ExpiringItem {
  id?: number;
  name: string;
  section: string;
  due: string;
  days: number;
  opened: string | null;
}

export interface ShoppingItem {
  id: number;
  text: string;
  label: string;
  details: string;
  priceCents: number | null;
  done: boolean;
  note: string;
  link: string;
  group: string | null;
  starred: boolean;
  inventoryItemId: number | null;
  /** When it was last asked for. */
  requestedOn?: string | null;
  origin: string;
  low: boolean;
}

interface ShoppingGroup {
  title: string;
  items: ShoppingItem[];
}

export interface ShoppingSection {
  title: string;
  items: ShoppingItem[];
  groups: ShoppingGroup[];
}

export interface PurchasedSection {
  title: string;
  items: PurchasedItem[];
  groups: { title: string; items: PurchasedItem[] }[];
}

export interface PurchasedItem {
  name: string;
  details: string;
  priceCents: number | null;
  date?: string;
}

export interface DepletedItem {
  name: string;
  props: ItemProperties;
  section: string;
  essential: boolean;
}

export interface KitchenState {
  today: string;
  inventory: InventorySection[];
  expiring: ExpiringItem[];
  shopping: ShoppingSection[];
  purchased: PurchasedSection[];
  depleted: { active: DepletedItem[]; bought: DepletedItem[] };
  shopGroups: string[];
  inventorySections: string[];
  // Shops we chose ourselves, by product key.
  stores: Record<string, string[]>;
}

type InventoryReference = { id: number; name?: string } | { id?: number; name: string };
type ShoppingReference = { id: number; text?: string } | { id?: number; text: string };
type ProductFields = { details?: string; priceCents?: number | null };
type PantryDetails = ProductFields & { section?: string; props?: Record<string, string> };

export type Operation =
  | ({ op: 'inv.add'; name: string } & PantryDetails)
  | ({ op: 'inv.set'; all?: boolean; section?: string } & InventoryReference & ProductFields & { props?: Record<string, string>; prop?: string; value?: string })
  | ({ op: 'inv.low'; low: boolean; all?: boolean } & InventoryReference)
  | ({ op: 'inv.remove'; addToShopping?: boolean; all?: boolean } & InventoryReference)
  | ({ op: 'shop.add'; text: string; group?: string; note?: string; keepStock?: boolean } & ProductFields)
  | { op: 'shop.stores'; text: string; stores: string[] }
  | ({ op: 'shop.star'; starred: boolean } & ShoppingReference)
  | ({ op: 'shop.purchase'; pantry?: PantryDetails } & ShoppingReference)
  | ({ op: 'shop.remove' } & ShoppingReference)
  | { op: 'recipe.favorite'; name: string; favorite: boolean }
  | { op: 'recipe.cooked'; name: string }
  | ExpenseOperation
  | { op: 'purchase.import'; purchase: Purchase };

export type Mutate = (payload: Operation, done?: { text: string; undo?: Operation }) => Promise<boolean>;
// An unknown product needs a category once.
export type AddToList = (name: string, group?: string) => Promise<'saved' | 'category' | 'failed'>;
export type KitchenPage = 'overview' | 'pantry' | 'shopping' | 'expenses' | 'recipes';

export interface Expense {
  id: number;
  date: string;
  store: string;
  category: string;
  item: string;
  amountCents: number;
}

export interface ExpenseLedger {
  month: string;
  months: string[];
  today?: string;
  transactions: Expense[];
  budgetCents: number | null;
}

export type ExpenseOperation =
  | ({ op: 'expense.add' } & Omit<Expense, 'id'>)
  | ({ op: 'expense.update' } & Expense)
  | { op: 'expense.remove'; id: number }
  | { op: 'expense.budget'; month: string; limitCents: number | null };

interface StoreObservation {
  store: string;
  medianCents: number;
  days: number;
  lastDate: string;
}

export interface PriceReminder {
  key: string;
  unit: 'kg' | 'l';
  lower: StoreObservation;
  higher: StoreObservation;
}

export interface ProductPrice {
  key: string;
  unit: 'kg' | 'l' | null;
  cents: number;
  stores: { store: string; cents: number; unitCents: number | null; lastDate: string }[];
  best: string[];
}

export interface PriceReport {
  products: ProductPrice[];
  today: string;
  capped: boolean;
  reminders: PriceReminder[];
  items: {
    id: string;
    label: string;
    unit: 'kg' | 'l' | 'line';
    stores: {
      store: string;
      medianCents: number;
      lastCents: number;
      lastDate: string;
      samples: number;
    }[];
  }[];
}

export interface PurchasedLine {
  name: string;
  details?: string;
  brand?: string;
  quantity?: string;
  amount?: string | number;
  amountCents?: number;
  section?: string;
  category?: string;
  useBy?: string;
  pantry?: boolean;
}

export interface Purchase {
  date: string;
  store: string;
  receiptId?: string;
  totalCents?: number;
  items: PurchasedLine[];
}

export interface PurchaseResult {
  items: number;
  expenses: number;
  archived: number;
  historical?: number;
  duplicate: boolean;
}

export interface ReceiptDraft {
  date: string | null;
  store: string;
  totalCents: number | null;
  items: {
    name: string;
    details: string;
    quantity: string;
    amountCents: number | null;
    kind: 'item' | 'adjustment';
    source: string;
  }[];
}
