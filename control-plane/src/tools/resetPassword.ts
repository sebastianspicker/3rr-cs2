/**
 * Sets a new password while the panel is stopped, for an administrator who lost theirs:
 *   node dist/src/tools/resetPassword.js USERNAME [--admin]
 * The password comes from standard input, so it stays out of the process list and the shell
 * history. `--admin` also makes the user an administrator.
 */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from '../features/auth/passwords';
import { createAuthRepository } from '../features/auth/repository';
import { createUsersRepository } from '../features/users/repository';
import { createPanelDatabase } from '../infrastructure/sqlite';
import { passwordProblem } from '../shared/passwordPolicy';

async function readPassword(): Promise<string> {
  const interactive = process.stdin.isTTY === true;
  if (interactive) process.stderr.write('New password (not shown): ');
  // Readline echoes to its output, so give it one that discards everything.
  const output = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output, terminal: interactive });
  for await (const line of lines) {
    if (interactive) process.stderr.write('\n');
    lines.close();
    return line;
  }
  return '';
}

async function resetPassword(args: string[]): Promise<string> {
  const makeAdmin = args.includes('--admin');
  const [username, ...rest] = args.filter((arg) => arg !== '--admin');
  if (!username || rest.length > 0) throw new Error('Usage: resetPassword.js USERNAME [--admin]');

  const db = createPanelDatabase({ nodeEnv: process.env.NODE_ENV ?? 'development' });
  try {
    const user = createAuthRepository(db).findByUsername(username);
    if (!user) throw new Error(`There is no user "${username}"`);
    const password = await readPassword();
    const problem = passwordProblem(password);
    if (problem) throw new Error(`Password ${problem}`);
    const hash = await hashPassword(password);
    if (!hash) throw new Error('The password could not be hashed');
    const users = createUsersRepository(db);
    users.updateUserPassword(user.id, hash);
    if (makeAdmin) users.setUserRole(user.id, true);
    return `Password of "${username}" changed. All sessions of this user have ended.`;
  } finally {
    db.close();
  }
}

resetPassword(process.argv.slice(2)).then(
  (message) => process.stderr.write(`${message}\n`),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
);
