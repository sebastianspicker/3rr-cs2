/** Stored-credential encryption, key rotation and opt-in first-admin bootstrap. */
import type Database from 'better-sqlite3';
import bcrypt from 'bcrypt';
import logger from '../logging';
import { passwordProblem } from '../../shared/passwordPolicy';
import {
  decryptRconSecret,
  encryptRconSecret,
  getPreviousRconSecretKey,
  hasRconSecretKey,
  isEncryptedRconSecret,
} from '../credentials/rconCredential';

export function bootstrapDatabase(db: Database.Database): void {
  encryptStoredRconPasswords(db);
  createInitialAdmin(db);
}

interface StoredCredential {
  id: number;
  rconPassword: string;
}

const canDecrypt = (value: string, key?: Buffer): boolean => {
  try {
    decryptRconSecret(value, key);
    return true;
  } catch {
    return false;
  }
};

/**
 * Brings every stored password under the current key: rows that only RCON_SECRET_KEY_PREVIOUS
 * opens are rewritten, plaintext rows are encrypted. Returns the number of rewritten rows.
 */
export function encryptStoredRconPasswords(db: Database.Database): number {
  if (!hasRconSecretKey()) return 0;
  const previousKey = getPreviousRconSecretKey();
  // Otherwise SQLite leaves the replaced plaintext in unused parts of the file.
  db.pragma('secure_delete = ON');
  const update = db.prepare('UPDATE servers SET rconPassword = ? WHERE id = ?');
  const { encrypted, rotated, unreadable, plaintextLeft } = db
    .transaction(() => {
      const rows = db.prepare('SELECT id, rconPassword FROM servers').all() as StoredCredential[];
      const locked = rows.filter((row) => isEncryptedRconSecret(row.rconPassword));
      const unreadableRows = locked.filter((row) => !canDecrypt(row.rconPassword));
      const movable = previousKey
        ? unreadableRows.filter((row) => canDecrypt(row.rconPassword, previousKey))
        : [];
      for (const row of movable) {
        const password = decryptRconSecret(row.rconPassword, previousKey);
        update.run(encryptRconSecret(password), row.id);
      }
      const plaintext = rows.filter(
        (row) => row.rconPassword && !isEncryptedRconSecret(row.rconPassword)
      );
      const stillUnreadable = unreadableRows.length - movable.length;
      // A key that opens none of the stored passwords is probably the wrong one. Encrypting
      // more with it would leave credentials under two keys.
      const keyIsWrong = stillUnreadable > 0 && stillUnreadable === locked.length;
      if (!keyIsWrong) {
        for (const row of plaintext) update.run(encryptRconSecret(row.rconPassword), row.id);
      }
      return {
        encrypted: keyIsWrong ? 0 : plaintext.length,
        rotated: movable.length,
        unreadable: stillUnreadable,
        plaintextLeft: keyIsWrong ? plaintext.length : 0,
      };
    })
    .immediate();
  if (unreadable > 0) {
    logger.error(
      { unreadable, plaintextLeft },
      '[db] RCON_SECRET_KEY does not match stored RCON passwords; restore the right key, or add the servers again'
    );
  }
  if (encrypted > 0) removeOldPages(db);
  logger.info({ encrypted, rotated }, '[db] Stored RCON credentials checked');
  return encrypted + rotated;
}

/** Older versions replaced plaintext without secure_delete; a rewrite drops those remains. */
function removeOldPages(db: Database.Database): void {
  try {
    db.exec('VACUUM');
  } catch (err) {
    logger.warn(
      { err },
      '[db] VACUUM failed; old plaintext passwords may remain in the file. Stop the panel and run VACUUM on it'
    );
  }
}

/** Placeholders keep their word whatever digits or signs are added to reach the length. */
const PLACEHOLDER_WORDS = new Set([
  'admin',
  'administrator',
  'changeme',
  'changemeplease',
  'changethis',
  'default',
  'letmein',
  'password',
  'qwerty',
]);

function isPlaceholderPassword(password: string): boolean {
  const letters = password.toLowerCase().replace(/[^\p{L}]/gu, '');
  return new Set(letters).size <= 1 || PLACEHOLDER_WORDS.has(letters);
}

const countUsers = (db: Database.Database): number =>
  db.prepare('SELECT COUNT(*) FROM users').pluck().get() as number;

function createInitialAdmin(db: Database.Database): void {
  if (countUsers(db) > 0) {
    logger.info('[db] Users already exist; skipping default user creation');
    return;
  }
  if (process.env.ALLOW_DEFAULT_CREDENTIALS !== 'true') {
    logger.warn(
      '[db] No users in DB and ALLOW_DEFAULT_CREDENTIALS is not "true". Set ALLOW_DEFAULT_CREDENTIALS=true and DEFAULT_USERNAME/DEFAULT_PASSWORD to create the first admin, or add a user by other means.'
    );
    return;
  }

  const username = process.env.DEFAULT_USERNAME?.trim() ?? '';
  const password = process.env.DEFAULT_PASSWORD ?? '';
  if (!username || !password)
    exitWithError(
      '[db] ALLOW_DEFAULT_CREDENTIALS=true requires non-empty DEFAULT_USERNAME and DEFAULT_PASSWORD. DEFAULT_USERNAME must not be empty after trimming whitespace.'
    );
  if (username.length > 255) {
    exitWithError('[db] DEFAULT_USERNAME must be at most 255 characters after trimming whitespace');
  }
  if (process.env.NODE_ENV === 'production' && isPlaceholderPassword(password)) {
    exitWithError('[db] DEFAULT_PASSWORD uses a weak placeholder value in production');
  }
  const problem = passwordProblem(password);
  if (problem) exitWithError(`[db] DEFAULT_PASSWORD ${problem}`);

  const hash = bcrypt.hashSync(password, 12);
  const created = db
    .transaction(() => {
      // Another process on the same new database may have been faster.
      if (countUsers(db) > 0) return false;
      db.prepare(`INSERT INTO users (username, password, is_admin) VALUES (?, ?, 1)`).run(
        username,
        hash
      );
      return true;
    })
    .immediate();
  logger.info(
    created ? '[db] Default user created successfully' : '[db] Default user already created'
  );
}

function exitWithError(message: string): never {
  logger.error(message);
  process.exit(1);
}
