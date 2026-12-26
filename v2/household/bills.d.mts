export interface Bill {
  id: string;
  name: string;
  months: 1 | 3 | 6 | 12;
  cents: number;
  day: number;
  due: string;
}
export function isBillList(value: unknown): value is Bill[];
export function markPaid(bill: Bill): Bill;
export function billSummary(bills: Bill[], today: string): {
  rows: { bill: Bill; reserve: number; late: number; upcoming: string[] }[];
  monthlyCents: number;
  reserveCents: number;
  dueCents: number;
  lateCents: number;
};
