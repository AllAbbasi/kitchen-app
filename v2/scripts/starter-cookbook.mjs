import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const seed = fileURLToPath(new URL('../../scripts/add-quick-recipes.mjs', import.meta.url));

// A new database holding only the schema and the project's own quick recipes,
// for checkouts that do not have a cookbook of their own.
export function createStarterDatabase(filename) {
  execFileSync(process.execPath, [seed], { env: { ...process.env, KITCHEN_DB: filename }, stdio: 'ignore' });
}
