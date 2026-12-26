import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billSummary, isBillList, markPaid } from '../household/bills.mjs';

const rent = { id: 'rent', name: 'Rent', months: 1, cents: 100000, due: '2028-01-31', day: 31 };

test('short months clamp while keeping the original billing day', () => {
  const feb = markPaid(rent);
  assert.equal(feb.due, '2028-02-29');
  assert.equal(markPaid(feb).due, '2028-03-31');
  assert.equal(rent.due, '2028-01-31');
  const yearly = { ...rent, due: '2028-02-29', months: 12, day: 29 };
  assert.equal(markPaid(yearly).due, '2029-02-28');
  assert.equal([1,2,3,4].reduce(b => markPaid(b), yearly).due, '2032-02-29');
  assert.equal(markPaid({ ...rent, months: 3 }).due, '2028-04-30');
  assert.equal(markPaid({ ...rent, months: 6 }).due, '2028-07-31');
});

test('30-day window includes today, a second monthly occurrence when applicable and excludes day 31', () => {
  assert.equal(billSummary([rent], '2028-01-31').dueCents, 200000);
  assert.deepEqual(billSummary([rent], '2028-01-31').rows[0].upcoming, ['2028-01-31', '2028-02-29']);
  assert.equal(billSummary([rent], '2028-01-30').dueCents, 100000);
  assert.equal(billSummary([rent], '2028-01-01').dueCents, 0);
  assert.equal(billSummary([rent], '2028-04-01').dueCents, 100000);
});

test('overdue occurrences remain separate until individually marked paid', () => {
  const state = billSummary([rent], '2028-03-10');
  assert.equal(state.lateCents, 200000);
  assert.equal(state.dueCents, 100000);
  assert.deepEqual(state.rows[0].upcoming, ['2028-03-31']);
  assert.equal(billSummary([markPaid(rent)], '2028-03-10').lateCents, 100000);
});

test('reserves cover non-monthly bills with cent rounding and no double counting', () => {
  const bills = [rent, ...[3, 6, 12].map(months => ({ ...rent, id: String(months), cents: 12001, months }))];
  const state = billSummary(bills, '2028-01-25');
  assert.equal(state.reserveCents, 7003);
  assert.equal(state.monthlyCents, 107003);
  assert.equal(state.dueCents, 136003);
  assert.equal(billSummary([], '2028-01-25').monthlyCents, 0);
});

test('invalid or duplicate records fail validation without replacing saved bills', () => {
  assert.ok(isBillList([rent, { ...markPaid(rent), id: 'next' }]));
  for (const bad of [null, 'hi', [rent, rent], [null], ...[{ name: ' ' }, { due: '2028-02-30' },
    { cents: 0 }, { cents: 3.5 }, { months: 0 }, { day: 29 }, { day: 32 }].map(change => [{ ...rent, ...change }])]) {
    assert.equal(isBillList(bad), false);
  }
});
