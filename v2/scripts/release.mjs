import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { verifyGet } from './release-check.mjs';

const { values } = parseArgs({ options: { login: { type: 'boolean' }, 'dry-run': { type: 'boolean' } } });
const run = (program, args, options = {}) => execFileSync(program, args, { stdio: 'inherit', ...options });
const wrangler = (...args) => run('wrangler', args);
const config = 'v2/dist-cloudflare/wrangler.json';
function load(file) {
  if (statSync(file).mode & 0o077) throw new Error('Restrict ' + file + ' to its owner with chmod 600.');
  return JSON.parse(readFileSync(file, 'utf8'));
}
const { worker, origin, database, account, archive } = load('v2/.env.release.json');
if (!/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(worker) || !/^[a-f0-9]{32}$/.test(account) ||
    !/^[a-f0-9-]{36}$/.test(database) || new URL(origin).origin !== origin ||
    !origin.startsWith('https://' + worker + '.') || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin)) {
  throw new Error('Invalid Worker target. Check the private release profile.');
}
process.env.CLOUDFLARE_ACCOUNT_ID = account;
const { KITCHEN_ACCESS_PASSWORD: password } = load('v2/.env.' + worker + '.json');
if (typeof password !== 'string' || password.length < 16) throw new Error('Private kitchen password required.');
const telegram = existsSync('v2/.env.telegram.json') && existsSync('v2/scripts/register-telegram.mjs');
const secrets = { KITCHEN_ACCESS_PASSWORD: password };
if (telegram) {
  const inputs = load('v2/.env.telegram.json');
  for (const field of ['KITCHEN_TELEGRAM_BOT_TOKEN', 'KITCHEN_TELEGRAM_WEBHOOK_SECRET', 'KITCHEN_TELEGRAM_BOT_USERNAME']) {
    if (typeof inputs[field] !== 'string' || !inputs[field]) throw new Error('Incomplete Telegram settings.');
    secrets[field] = inputs[field];
  }
}

async function release() {
  if (!values['dry-run']) {
    if (values.login) {
      try {
        wrangler('login', '--device', '--browser=false', '--scopes', 'account:read', 'user:read', 'workers_scripts:write', 'd1:write');
      } catch {
        throw new Error('Cloudflare sign-in did not complete. Nothing was deployed. Run bash v2/release.sh --login to get a fresh code.');
      }
    }
    // Fail before changing anything if this is the wrong household or the login expired.
    await verifyGet(origin, '/api/state', 401);
    await verifyGet(origin, '/api/health', 200, { password });
    const databases = JSON.parse(run('wrangler', ['d1', 'list', '--json'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    }));
    if (!databases.some(row => row.uuid === database && row.name === worker)) {
      throw new Error('The selected account does not contain the configured household database.');
    }
  }
  run('npm', ['--prefix', 'v2', 'test']);
  run('npm', ['--prefix', 'v2', 'run', 'build:cloudflare', '--', '--name', worker, '--origin', origin, '--account-id', account, '--database-id', database]);
  const args = ['--config', config];
  wrangler('deploy', ...args, '--dry-run');
  if (values['dry-run']) return;
  if (telegram) {
    run(process.execPath, ['v2/scripts/register-telegram.mjs', '--check-bot'], { env: { ...process.env, ...secrets } });
  }
  wrangler('d1', 'migrations', 'apply', 'DB', '--remote', '--force', ...args);
  const dir = mkdtempSync(path.join(tmpdir(), 'kitchen-release-'));
  try {
    const file = path.join(dir, 'secrets.json');
    writeFileSync(file, JSON.stringify(secrets), { flag: 'wx', mode: 0o600 });
    wrangler('deploy', ...args, '--secrets-file', file);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  await verifyGet(origin, '/api/state', 401);
  await verifyGet(origin, '/api/state', 200, { password });
  if (existsSync('v2/plan/index.html')) await verifyGet(origin, '/plan/', 200, { afterDeploy: true });
  if (archive && existsSync('v2/scripts/restore-depleted.mjs')) {
    run(process.execPath, ['v2/scripts/restore-depleted.mjs', '--backup', archive, ...args, '--remote']);
  }
  if (telegram) {
    const status = await (await verifyGet(origin, '/api/telegram', 200, { password, afterDeploy: true })).json();
    if (!status.enabled || status.bot !== secrets.KITCHEN_TELEGRAM_BOT_USERNAME) throw new Error('Telegram setup not confirmed.');
    run(process.execPath, ['v2/scripts/register-telegram.mjs', origin], { env: { ...process.env, ...secrets } });
  }
  console.log('Verified household deployment at ' + origin);
}
try {
  await release();
} catch (error) {
  console.error(error.status ? 'Release command failed. Review the output above.' : error.message);
  process.exitCode = 1;
}
