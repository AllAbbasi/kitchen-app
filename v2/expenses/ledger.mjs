import { badInput, object, text } from '../server/validation.mjs';

const swissDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function getExpensePeriod(value) {
  const today = swissDate.format(new Date());
  const currentMonth = today.slice(0, 7);
  const month = value ?? currentMonth;
  if (typeof month !== 'string' || !/^(?:17|18|19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(month)) {
    throw badInput('ماه را به صورت یک ماه میلادی معتبر وارد کنید.');
  }
  return { month, today, currentMonth };
}

export function expenseFields(value) {
  const body = object(value, 'درخواست');
  const date = text(body.date, 'تاریخ', { limit: 10 });
  const parsed = new Date(`${date}T00:00:00Z`);
  getExpensePeriod(date.slice(0, 7));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw badInput('تاریخ خرید را به صورت یک تاریخ میلادی معتبر وارد کنید.');
  }
  const { amountCents } = body;
  if (!Number.isSafeInteger(amountCents) || Math.abs(amountCents) > 100000000 || amountCents === 0) {
    throw badInput('مبلغ باید به فرانک، با حداکثر دو رقم اعشار و غیرصفر باشد.');
  }
  return [
    date,
    text(body.store, 'فروشگاه', { limit: 100 }),
    text(body.category, 'دسته', { limit: 100 }),
    text(body.item, 'شرح تراکنش', { limit: 200 }),
    amountCents,
  ];
}

export function expenseId(body) {
  const { id } = object(body, 'درخواست');
  if (!Number.isSafeInteger(id) || id < 1) throw badInput('شناسهٔ تراکنش نامعتبر است.');
  return id;
}

export function ledgerResponse(period, monthRows, transactions, budget) {
  const { month, today, currentMonth } = period;
  const months = [...new Set([currentMonth, month, ...monthRows.map(row => row.month)])].sort().reverse();
  return { month, months, today, transactions, budgetCents: budget?.limitCents ?? null };
}

export const expenseSql = {
  dates: 'SELECT substr(date, 1, 7) AS month FROM v2_expenses UNION SELECT month FROM monthly_budgets ORDER BY month DESC',
  list: 'SELECT id, date, store, category, item, amount_cents AS amountCents FROM v2_expenses WHERE date BETWEEN ? AND ? ORDER BY date DESC, id DESC',
  priceSamples: `SELECT date, store, item, amount_cents AS amountCents FROM v2_expenses
    WHERE amount_cents > 0 AND date BETWEEN date(?, '-365 days') AND ? ORDER BY date DESC, id DESC LIMIT 2500`,
  budget: 'SELECT limit_cents AS limitCents FROM monthly_budgets WHERE month = ?',
  budgetSet: `INSERT INTO monthly_budgets (month, limit_cents) VALUES (?, ?)
    ON CONFLICT(month) DO UPDATE SET limit_cents = excluded.limit_cents`,
  budgetClear: 'DELETE FROM monthly_budgets WHERE month = ?',
  add: 'INSERT INTO v2_expenses(date, store, category, item, amount_cents) VALUES (?, ?, ?, ?, ?)',
  update: 'UPDATE v2_expenses SET date = ?, store = ?, category = ?, item = ?, amount_cents = ? WHERE id = ?',
  remove: 'DELETE FROM v2_expenses WHERE id = ?',
};

export function expenseWrite(body) {
  switch (body.op) {
    case 'expense.add': return [expenseSql.add, expenseFields(body)];
    case 'expense.update': return [expenseSql.update, [...expenseFields(body), expenseId(body)]];
    case 'expense.remove': return [expenseSql.remove, [expenseId(body)]];
    case 'expense.budget': {
      const { month } = getExpensePeriod(text(body.month, 'ماه', { limit: 7 }));
      const cents = body.limitCents;
      if (cents === null) return [expenseSql.budgetClear, [month]];
      if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 100_000_000) {
        throw badInput('بودجه باید مبلغ مثبتی به فرانک، با حداکثر دو رقم اعشار باشد.');
      }
      return [expenseSql.budgetSet, [month, cents]];
    }
    default: throw badInput('عملیات ناشناخته است.');
  }
}
