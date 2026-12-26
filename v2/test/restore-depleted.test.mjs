import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { restoreDepleted } from '../scripts/restore-depleted.mjs';

const item = { name: 'شیر', section: 'لبنیات', props: { تاریخ: '2026-12-12', جزئیات: "A private buyer's note" } };
const backup = { state: { depleted: { active: [item], bought: [] } } };

test('the restore CLI verifies the archive after a successful remote import with progress text', { skip: process.platform === 'win32' }, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'kitchen-test-import-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'archive.json'), JSON.stringify(backup));
  writeFileSync(join(cwd, 'wrangler'), `#!/bin/sh
case " $* " in
  *" --file "*) : > imported; echo 'Import complete'; echo '[{"success":true,"results":[{"Total queries executed":1}]}]' ;;
  *" --command "*) if test -f imported; then echo '[{"results":[{"verified":1,"total":4}]}]'
                    else echo '[{"results":[{"verified":null,"total":3}]}]'; fi ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  const cli = fileURLToPath(new URL('../scripts/restore-depleted.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, '--config', 'kitchen.json', '--remote', '--backup', 'archive.json'],
    { cwd, env: { PATH: cwd }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /4 entries/);
});

test('remote D1 restore checks the marker with a query and imports the private archive only once', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../drizzle/0001_kitchen_state.sql', import.meta.url), 'utf8'));
  const stock = [{ name: 'bread' }];
  db.prepare('INSERT INTO kitchen_state VALUES (1, 9, ?)').run(JSON.stringify({ inventory: stock, depleted: [] }));
  const flags = [];
  let path;
  function wrangler(flag, value) {
    flags.push(flag);
    if (flag === '--command') {
      assert.match(value, /^\s*SELECT /);
      assert.doesNotMatch(value, /private buyer|شیر/);
      return [{ success: true, results: db.prepare(value).all() }];
    }
    assert.equal(flag, '--file');
    path = value;
    assert.equal(statSync(path).mode & 0o077, 0);
    db.exec(readFileSync(path, 'utf8'));
    return [{ success: true, results: [{ 'Total queries executed': 1, 'Rows written': 1 }] }];
  }
  assert.equal(restoreDepleted(backup, wrangler), 1);
  assert.deepEqual(flags, ['--command', '--file', '--command']);
  assert.equal(existsSync(path), false);
  const { payload, revision } = db.prepare('SELECT payload, revision FROM kitchen_state').get();
  const state = JSON.parse(payload);
  assert.deepEqual(state.inventory, stock);
  assert.equal(revision, 10);
  assert.equal(state.depleted[0].props.جزئیات, item.props.جزئیات);
  // A subsequent deletion by the household must survive another deployment.
  state.depleted = [];
  db.prepare('UPDATE kitchen_state SET payload=?').run(JSON.stringify(state));
  flags.length = 0;
  assert.equal(restoreDepleted(backup, wrangler), 0);
  assert.deepEqual(flags, ['--command']);
  assert.equal(db.prepare('SELECT revision FROM kitchen_state').get().revision, 10);
});

test('a missing target, mismatched marker, or failed readback never reports a restored archive', () => {
  for (const results of [[], [{ verified: 0, total: 3 }], [{ 'Total queries executed': 1 }]]) {
    assert.throws(() => restoreDepleted(backup, flag => {
      assert.equal(flag, '--command');
      return [{ results }];
    }), /verification failed/);
  }
  let path;
  assert.throws(() => restoreDepleted(backup, (flag, input) => {
    if (flag === '--file') path = input;
    return [{ results: [{ verified: null, total: 0 }] }];
  }), /verification failed/);
  assert.ok(path);
  assert.equal(existsSync(path), false);
});
