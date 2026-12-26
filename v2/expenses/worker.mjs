import { ApiError } from '../server/validation.mjs';
import { expenseSql, expenseWrite, getExpensePeriod, ledgerResponse } from './ledger.mjs';
import { priceReport, readPriceQuery } from './prices.mjs';

export async function getExpenses(db, value) {
  const period = getExpensePeriod(value);
  const { month } = period;
  const [months, transactions, budget] = await db.batch([
    db.prepare(expenseSql.dates),
    db.prepare(expenseSql.list).bind(`${month}-01`, `${month}-31`),
    db.prepare(expenseSql.budget).bind(month),
  ]);
  return ledgerResponse(period, months.results, transactions.results, budget.results[0]);
}

export async function getPrices(db, query) {
  const search = readPriceQuery(query);
  const { today } = getExpensePeriod();
  const { results } = await db.prepare(expenseSql.priceSamples).bind(today, today).all();
  return priceReport(results, today, search);
}

export async function applyExpenseOperation(db, body) {
  const [sql, fields] = expenseWrite(body);
  const { meta } = await db.prepare(sql).bind(...fields).run();
  if (!meta.changes && body.op !== 'expense.budget') throw new ApiError(404, 'تراکنش پیدا نشد.');
  return body.op === 'expense.add' ? { id: Number(meta.last_row_id) } : null;
}
