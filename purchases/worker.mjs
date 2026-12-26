import { ApiError } from '../server/validation.mjs';
import { applyPurchaseToKitchen, inventoryCategories, readKitchen } from '../worker/kitchen.mjs';
import { normalizePurchase, purchaseIdentity, repeatedPurchase } from './model.mjs';

const readImport = 'SELECT fingerprint, result_json FROM purchase_imports WHERE import_key = ?';
const claimImport = `
  INSERT INTO purchase_imports (import_key, fingerprint, attempt, result_json)
  SELECT ?, ?, ?, ?
  WHERE (SELECT revision FROM kitchen_state WHERE id = 1) IS ?
  ON CONFLICT(import_key) DO NOTHING
`;
const claimedByAttempt = 'EXISTS (SELECT 1 FROM purchase_imports WHERE import_key = ? AND attempt = ?)';
const storeKitchen = `
  INSERT INTO kitchen_state (id, revision, payload)
  SELECT 1, 0, ? WHERE ${claimedByAttempt}
  ON CONFLICT(id) DO UPDATE SET revision = revision + 1, payload = excluded.payload
`;
const storeExpense = `
  INSERT INTO v2_expenses (date, store, category, item, amount_cents)
  SELECT ?, ?, ?, ?, ? WHERE ${claimedByAttempt}
`;

export async function importPurchase(db, input) {
  const initial = await readKitchen(db);
  const purchase = normalizePurchase(input, inventoryCategories(initial.state));
  const { key, fingerprint, keys, fingerprints } = await purchaseIdentity(purchase);
  const byKey = (value) => db.prepare(readImport).bind(value).first();
  async function saved() {
    for (const candidate of keys) {
      const existing = await byKey(candidate);
      if (existing) return existing;
    }
    return null;
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    const prior = repeatedPurchase(await saved(), fingerprints);
    if (prior) return prior;

    const { state, revision } = attempt === 0 ? initial : await readKitchen(db);
    const result = applyPurchaseToKitchen(state, purchase);
    const token = crypto.randomUUID();
    // The receipt claim and each guarded write commit together. If another
    // request advanced the revision, the claim and all writes affect zero rows.
    const [claim] = await db.batch([
      db.prepare(claimImport).bind(key, fingerprint, token, JSON.stringify(result), revision),
      db.prepare(storeKitchen).bind(JSON.stringify(state), key, token),
      ...purchase.costs.map((fields) => db.prepare(storeExpense).bind(...fields, key, token)),
    ]);
    if (claim.meta.changes === 1) return result;
  }

  const replay = repeatedPurchase(await saved(), fingerprints);
  if (replay) return replay;
  throw new ApiError(409, 'هم‌زمان آشپزخانه تغییر کرد. لطفاً خرید را دوباره ثبت کنید.');
}
