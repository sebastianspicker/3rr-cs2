/** Online copy of the panel database. */
import Database from 'better-sqlite3';

/**
 * Copies `source` to the empty file `target` and checks the result. SQLite's online backup
 * includes changes that are still in a journal, which copying the file does not.
 */
export async function copyDatabase(source: string, target: string): Promise<void> {
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  const copy = new Database(target, { readonly: true });
  try {
    const result = copy.pragma('integrity_check', { simple: true });
    if (result !== 'ok') throw new Error(`integrity check: ${String(result)}`);
    // A source that stays locked, or is empty itself, gives an empty copy without an error.
    if (!copy.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'users'`).get()) {
      throw new Error('the copy has no panel tables; the source is locked or not a panel database');
    }
  } finally {
    copy.close();
  }
}
