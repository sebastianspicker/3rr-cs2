/**
 * Copies the panel database while the panel is running:
 *   node dist/src/tools/backupDatabase.js TARGET_FILE
 * The target must not exist; it will contain all users and the encrypted RCON passwords.
 */
import fs from 'node:fs';
import path from 'node:path';
import { copyDatabase } from '../infrastructure/sqlite/databaseBackup';

async function backupDatabase(args: string[]): Promise<string> {
  const [name, ...rest] = args;
  // SQLite's wrapper trims file names; the check below must see the same name.
  const target = name?.trim();
  const source = process.env.DB_PATH?.trim();
  if (!target || rest.length > 0) throw new Error('Usage: backupDatabase.js TARGET_FILE');
  if (!source) throw new Error('DB_PATH must name the panel database');

  // Creating the file first makes it private from the start and refuses an existing one.
  fs.closeSync(fs.openSync(target, 'wx', 0o600));
  try {
    await copyDatabase(source, target);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`Backup failed, do not use ${path.resolve(target)}: ${reason}`, { cause });
  }
  return `Backup written to ${path.resolve(target)}. Keep RCON_SECRET_KEY in a different place.`;
}

backupDatabase(process.argv.slice(2)).then(
  (message) => process.stderr.write(`${message}\n`),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
);
