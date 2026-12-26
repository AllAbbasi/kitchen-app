import { readFileSync } from 'node:fs';
import { tx } from '../../lib/db.mjs';
import * as store from '../../lib/store.mjs';
import { todayISO } from '../../lib/date.mjs';
import { normalizeStock } from '../catalogue/items.mjs';
import { expenseSql } from '../expenses/ledger.mjs';
import { getExpenses } from '../expenses/node.mjs';
import {
  clearProductLow, ensureCatalogue, inventoryRecords, markReplenished, recordProductPurchase, shoppingRecords, updateStockProduct,
} from '../server/catalogue.mjs';
import {
  normalizePurchase, purchaseIdentity, purchaseSections, receiptHistoryGroup, receiptItemDetails,
  receiptTargets, repeatedPurchase,
} from './model.mjs';

const schema = readFileSync(new URL('../drizzle/0004_purchase_imports.sql', import.meta.url), 'utf8');
export async function importPurchase(input) {
  ensureCatalogue();
  const sections = [...new Set([...purchaseSections, ...store.inventoryView().map(({ title }) => title)])];
  const purchase = normalizePurchase(input, sections);
  const { key, fingerprint, keys, fingerprints } = await purchaseIdentity(purchase);
  // The ledger initializes and migrates its schema in its own transaction.
  if (purchase.costs.length) getExpenses(purchase.date.slice(0, 7));

  return tx((db) => {
    db.exec(schema);
    const readImport = db.prepare('SELECT fingerprint, result_json FROM purchase_imports WHERE import_key = ?');
    let saved;
    for (const candidate of keys) {
      saved = readImport.get(candidate);
      if (saved) break;
    }
    const replay = repeatedPurchase(saved, fingerprints);
    if (replay) return replay;

    let archived = 0;
    let historical = 0;
    const stockedOn = todayISO();
    const { active, bought } = store.depletedView();
    const depleted = [...active, ...bought];
    for (const item of purchase.items) {
      if (item.amountCents < 0) continue;
      const { carts, stock, section, updates, historyOnly } = receiptTargets(item, inventoryRecords(), shoppingRecords(db), depleted);
      recordProductPurchase(db, {
        name: item.name, details: receiptItemDetails(item), priceCents: item.amountCents,
      }, {
        date: purchase.date, group: carts[0]?.group ?? receiptHistoryGroup(item.name), carts,
        reason: historyOnly ? 'historical_purchase' : 'purchase_recorded',
      });
      archived += carts.length;
      if (historyOnly) {
        historical++;
        continue;
      }
      if (!item.pantry) continue;
      if (stock) {
        updateStockProduct(db, stock, stock.name, { ...updates, stockedOn });
      } else {
        const normalized = normalizeStock(item.name, { ...updates, stockedOn });
        store.inventoryAdd(normalized.name, { section, props: normalized.props, date: purchase.date });
      }
      clearProductLow(item.name);
      markReplenished(db, item.name, purchase.date);
    }

    if (purchase.costs.length) {
      const expense = db.prepare(expenseSql.add);
      for (const fields of purchase.costs) expense.run(...fields);
    }
    const result = { items: purchase.items.length, expenses: purchase.costs.length, archived, historical, duplicate: false };
    db.prepare(`INSERT INTO purchase_imports (import_key, fingerprint, attempt, result_json)
      VALUES (?, ?, ?, ?)`).run(key, fingerprint, '', JSON.stringify(result));
    return result;
  });
}
