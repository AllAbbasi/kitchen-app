import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeStock } from '../catalogue/items.mjs';
import { object, text } from '../server/validation.mjs';

const quote = value => "'" + value.replace(/'/g, "''") + "'";
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
const sourceKey = '$.gptSiteDepletionImport';

function archiveFromBackup(backup) {
  const source = object(backup?.state?.depleted, 'بایگانی');
  const entries = ['active', 'bought'].flatMap(status => {
    if (!Array.isArray(source[status]) || source[status].length > 2000) throw new Error('Invalid depletion archive.');
    return source[status].map(value => {
      const row = object(value, 'قلم');
      const props = Object.fromEntries(Object.entries(object(row.props, 'ویژگی‌ها')).map(([key, entry]) => {
        if (forbiddenKeys.has(key) || key.length > 100 || (entry != null &&
            typeof entry !== 'boolean' && !Number.isFinite(entry) && !(typeof entry === 'string' && entry.length <= 2000))) {
          throw new Error('Invalid depletion archive property.');
        }
        return [key, entry];
      }));
      const item = normalizeStock(text(row.name, 'نام قلم'), props);
      return { ...item, section: text(row.section, 'دسته', { optional: true }), status };
    });
  });
  if (!entries.length) throw new Error('The backup contains no depleted items.');
  return entries;
}

export function depletionRestoreSql(backup) {
  const entries = archiveFromBackup(backup);
  const payload = JSON.stringify(entries);
  const digest = createHash('sha256').update(payload).digest('hex');
  // The archive and its marker are written together. The live payload is merged in place.
  const update = `
    UPDATE kitchen_state AS kitchen
    SET revision = revision + 1, payload = json_set(
      payload, '${sourceKey}', ${quote(digest)}, '$.depleted',
      json((
        SELECT json_group_array(json(entry))
        FROM (
          SELECT value AS entry FROM json_each(kitchen.payload, '$.depleted')
          UNION ALL
          SELECT incoming.value FROM json_each(${quote(payload)}) AS incoming
          WHERE NOT EXISTS (
            SELECT 1 FROM json_each(kitchen.payload, '$.depleted') AS current
            WHERE json_extract(current.value, '$.name') = json_extract(incoming.value, '$.name')
              AND json_extract(current.value, '$.section') = json_extract(incoming.value, '$.section')
              AND json_extract(current.value, '$.props.تاریخ') IS json_extract(incoming.value, '$.props.تاریخ')
          )
        )
      ))
    )
    WHERE id = 1 AND json_type(payload, '$.depleted') = 'array' AND json_type(payload, '${sourceKey}') IS NULL;`;
  const verify = `
    SELECT json_extract(payload, '${sourceKey}') = ${quote(digest)} AS verified,
      json_array_length(payload, '$.depleted') AS total
    FROM kitchen_state WHERE id = 1;`;
  return { update, verify };
}

function main() {
  const { values } = parseArgs({ options: {
    backup: { type: 'string' }, config: { type: 'string' }, remote: { type: 'boolean' }, local: { type: 'boolean' },
    'persist-to': { type: 'string' },
  } });
  if (!values.backup || !values.config || Boolean(values.remote) === Boolean(values.local) ||
      (values['persist-to'] && values.remote)) {
    throw new Error('Supply --backup, --config and exactly one of --remote or --local.');
  }
  const run = (flag, input) => {
    const args = ['d1', 'execute', 'DB', '--config', values.config, values.remote ? '--remote' : '--local', flag, input, '--json', '--yes'];
    if (values['persist-to']) args.push('--persist-to', values['persist-to']);
    try {
      const output = execFileSync('wrangler', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      // An import can print progress before its statistics. Only the marker query returns data we need.
      if (flag === '--command') return JSON.parse(output);
    } catch {
      // Query diagnostics can contain the private archive embedded in the SQL file.
      throw new Error('Wrangler could not execute the archive restore. Check the D1 configuration and sign-in.');
    }
  };
  const total = restoreDepleted(JSON.parse(readFileSync(values.backup, 'utf8')), run);
  console.log(`Depleted archive verified. Target has ${total} entries.`);
}

export function restoreDepleted(backup, run) {
  const { update, verify } = depletionRestoreSql(backup);
  // Remote --file is an import and only returns statistics. Query the count
  // and marker with --command, keeping item details out of process arguments.
  const status = () => run('--command', verify)[0]?.results?.[0];
  let result = status();
  if (result?.verified === null && Number.isSafeInteger(result.total)) {
    const folder = mkdtempSync(path.join(tmpdir(), 'kitchen-depleted-'));
    try {
      const file = path.join(folder, 'restore.sql');
      writeFileSync(file, update, { mode: 0o600 });
      run('--file', file);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    result = status();
  }
  if (result?.verified !== 1 || !Number.isSafeInteger(result.total)) {
    throw new Error('Archive verification failed. The target is missing or holds a different import marker.');
  }
  return result.total;
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
