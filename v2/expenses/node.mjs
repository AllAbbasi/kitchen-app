import { readFileSync } from 'node:fs';
import { getDb, tx } from '../../lib/db.mjs';
import { ApiError } from '../server/validation.mjs';
import { expenseSql, expenseWrite, getExpensePeriod, ledgerResponse } from './ledger.mjs';
import { priceReport, readPriceQuery } from './prices.mjs';

const schema = readFileSync(new URL('../drizzle/0002_expenses.sql', import.meta.url), 'utf8');
const budgetSchema = readFileSync(new URL('../drizzle/0007_monthly_budgets.sql', import.meta.url), 'utf8');
const importMarker = 'v2_expenses_imported';
let schemaReady = false;

function ledgerDb() {
  const db = getDb();
  if (schemaReady) return db;
  tx(conn => {
    conn.exec(schema);
    conn.exec(budgetSchema);
    if (conn.prepare('SELECT 1 FROM meta WHERE key = ?').get(importMarker)) return;
    conn.exec(`
      INSERT INTO v2_expenses(id, date, store, category, item, amount_cents)
      SELECT id, date, store, category, item, CAST(round(amount * 100) AS INTEGER)
      FROM expense_rows
      WHERE date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND round(amount * 100) <> 0
    `);
    conn.prepare("INSERT INTO meta(key,value) VALUES (?, '1')").run(importMarker);
  });
  schemaReady = true;
  return db;
}

export function getExpenses(value) {
  const period = getExpensePeriod(value);
  const { month } = period;
  const db = ledgerDb();
  const monthRows = db.prepare(`
    SELECT DISTINCT month FROM (
      SELECT substr(date, 1, 7) AS month FROM v2_expenses
      UNION
      SELECT substr(start_date, 1, 7) AS month FROM expense_months WHERE start_date IS NOT NULL
      UNION
      SELECT month FROM monthly_budgets
    ) WHERE month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
  `).all();
  const transactions = db.prepare(expenseSql.list).all(`${month}-01`, `${month}-31`);
  return ledgerResponse(period, monthRows, transactions, db.prepare(expenseSql.budget).get(month));
}

export function getPrices(query) {
  const search = readPriceQuery(query);
  const { today } = getExpensePeriod();
  return priceReport(ledgerDb().prepare(expenseSql.priceSamples).all(today, today), today, search);
}

export function applyExpenseOperation(body) {
  const [sql, fields] = expenseWrite(body);
  const result = ledgerDb().prepare(sql).run(...fields);
  if (!result.changes && body.op !== 'expense.budget') throw new ApiError(404, 'تراکنش پیدا نشد.');
  return body.op === 'expense.add' ? { id: Number(result.lastInsertRowid) } : null;
}
