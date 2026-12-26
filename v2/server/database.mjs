import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createStarterDatabase } from '../scripts/starter-cookbook.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const data = path.join(root, 'data');
const defaultDatabase = path.join(data, 'kitchen-v2.db');
const repositorySnapshot = path.join(data, 'kitchen-repo.db');

function existingFile(filename) {
  try {
    return fs.statSync(filename);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export async function configureDatabase() {
  const requestedPath = path.resolve(process.env.KITCHEN_V2_DB || defaultDatabase);
  const sourcePath = path.resolve(process.env.KITCHEN_V2_SEED || repositorySnapshot);
  const dirname = path.dirname(requestedPath);
  fs.mkdirSync(dirname, { recursive: true, mode: 0o700 });
  const databasePath = path.join(fs.realpathSync(dirname), path.basename(requestedPath));
  const protectedBases = [path.join(data, 'kitchen.db'), repositorySnapshot, sourcePath];
  if (process.env.KITCHEN_DB) protectedBases.push(path.resolve(process.env.KITCHEN_DB));
  const suffixes = ['', '-shm', '-wal', '-journal'];
  const protectedPaths = new Set(protectedBases.flatMap((file) => suffixes.map((suffix) => file + suffix)));

  const current = existingFile(databasePath);
  for (const protectedPath of protectedPaths) {
    const original = existingFile(protectedPath);
    const originalPath = original ? fs.realpathSync(protectedPath) : protectedPath;
    if (requestedPath === protectedPath || databasePath === originalPath ||
        (current && original && current.dev === original.dev && current.ino === original.ino)) {
      throw new Error('KITCHEN_V2_DB must point to a separate v2 database.');
    }
  }
  for (const suffix of suffixes) {
    const file = databasePath + suffix;
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.nlink !== 1)) {
      throw new Error(`Expected a regular SQLite file at ${file}.`);
    }
  }

  if (!current) {
    const staging = fs.mkdtempSync(path.join(path.dirname(databasePath), '.kitchen-v2-'));
    const snapshot = path.join(staging, 'snapshot.db');
    try {
      if (!process.env.KITCHEN_V2_SEED && !existingFile(sourcePath)) {
        createStarterDatabase(snapshot);
      } else {
        const source = new DatabaseSync(sourcePath, { readOnly: true });
        try {
          await backup(source, snapshot);
        } finally {
          source.close();
        }
      }
      fs.chmodSync(snapshot, 0o600);
      const check = new DatabaseSync(snapshot, { readOnly: true });
      try {
        const integrity = check.prepare('PRAGMA quick_check').get();
        if (integrity?.quick_check !== 'ok') throw new Error('The v2 seed failed SQLite integrity checking.');
        check.prepare('SELECT 1 FROM inventory_items LIMIT 1').get();
        check.prepare('SELECT 1 FROM recipes LIMIT 1').get();
      } finally {
        check.close();
      }
      try {
        fs.linkSync(snapshot, databasePath);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }

  const backupDirectory = requestedPath === defaultDatabase
    ? path.join(root, 'backups', 'v2')
    : `${databasePath}.backups`;
  const backupEntry = fs.lstatSync(backupDirectory, { throwIfNoEntry: false });
  if (backupEntry && !backupEntry.isDirectory()) {
    throw new Error('The v2 SQLite backup path must be a separate directory.');
  }

  process.env.KITCHEN_DB = databasePath;
  process.env.KITCHEN_BACKUP_DIR = backupDirectory;
  process.env.TZ ||= 'Europe/Zurich';
  return databasePath;
}
