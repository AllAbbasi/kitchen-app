const monthIndex = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

// Use UTC for calendar math so Europe/Zurich daylight-saving changes cannot move a payment.
function dueAt(bill, offset) {
  const index = monthIndex(bill.due) + offset * bill.months;
  const year = Math.floor(index / 12);
  const month = index % 12;
  const end = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(bill.day, end))).toISOString().slice(0, 10);
}

export function isBillList(value) {
  if (!Array.isArray(value)) return false;
  const ids = new Set();
  for (const row of value) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) ||
        typeof row.name !== 'string' || !row.name.trim() || row.name.length > 100 ||
        !Number.isInteger(row.cents) || row.cents < 1 || row.cents > 100_000_000 ||
        ![1, 3, 6, 12].includes(row.months) || !Number.isInteger(row.day) || row.day < 1 || row.day > 31 ||
        typeof row.due !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(row.due) ||
        row.due < '1700-01-01' || row.due > '9999-12-31' || dueAt(row, 0) !== row.due) return false;
    ids.add(row.id);
  }
  return true;
}

// Advancing exactly one occurrence keeps arrears visible. Retain the original day after a short month.
export function markPaid(bill) {
  return { ...bill, due: dueAt(bill, 1) };
}

function occurrencesBefore(bill, end) {
  if (bill.due >= end) return 0;
  const offset = Math.floor((monthIndex(end) - monthIndex(bill.due)) / bill.months);
  return offset + Number(dueAt(bill, offset) < end);
}

export function billSummary(bills, today) {
  const until = new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10);
  let monthlyCents = 0, reserveCents = 0, dueCents = 0, lateCents = 0;
  const rows = bills.map(bill => {
    const late = occurrencesBefore(bill, today);
    const soon = occurrencesBefore(bill, until) - late;
    // Round up each monthly contribution to a full cent so it covers the next full cycle.
    const reserve = bill.months === 1 ? 0 : Math.ceil(bill.cents / bill.months);
    monthlyCents += reserve || bill.cents;
    reserveCents += reserve;
    dueCents += soon * bill.cents;
    lateCents += late * bill.cents;
    const upcoming = Array.from({ length: soon }, (_, index) => dueAt(bill, late + index));
    return { bill, reserve, late, upcoming };
  }).sort((a, b) => a.bill.due.localeCompare(b.bill.due));
  return { rows, monthlyCents, reserveCents, dueCents, lateCents };
}
