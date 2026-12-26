import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStarterDatabase } from '../scripts/starter-cookbook.mjs';

test('a checkout without a cookbook starts a usable kitchen', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'kitchen-starter-'));
  process.env.KITCHEN_DB = path.join(directory, 'kitchen.db');
  process.env.KITCHEN_BACKUP_DIR = path.join(directory, 'backups');
  createStarterDatabase(process.env.KITCHEN_DB);
  const { operation, kitchenState, recipeList } = await import('../server/kitchen.mjs');
  const { closeDb } = await import('../../lib/db.mjs');
  t.after(() => { closeDb(); rmSync(directory, { recursive: true, force: true }); });

  assert.match(JSON.stringify(recipeList()), /quick\/pesto-pasta/);
  assert.equal(operation({ op: 'shop.add', text: 'شیر' }).group, 'لبنیات و تخم‌مرغ');
  operation({ op: 'inv.add', name: 'برنج' });
  assert.deepEqual(operation({ op: 'shop.add', text: 'برنج' }).finished, true);
  const names = kitchenState().shopping.flatMap(list => list.groups).flatMap(group => group.items);
  assert.equal(names.length, 2);
});
