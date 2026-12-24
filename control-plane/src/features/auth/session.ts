/** Creates signed-in sessions under a fresh id. */
import crypto from 'node:crypto';
import type { Request } from 'express';
import { credentialFingerprint } from '../../shared/credentialFingerprint';
import type { AuthUserRow } from './repository';

/**
 * Replaces the session, so copies of the previous cookie stop working. `keep` carries the
 * CSRF token of open pages and the sign-in time over a password change.
 */
export async function startUserSession(
  req: Request,
  user: AuthUserRow,
  keep: { csrfToken?: string; signedInAt?: number } = {}
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error as Error) : resolve()));
  });
  req.session.user = {
    id: user.id,
    username: user.username,
    is_admin: user.is_admin,
    credential: credentialFingerprint(user.password),
  };
  req.session.csrfToken = keep.csrfToken ?? crypto.randomBytes(32).toString('hex');
  req.session.signedInAt = keep.signedInAt ?? Date.now();
  await new Promise<void>((resolve, reject) => {
    req.session.save((error) => (error ? reject(error as Error) : resolve()));
  });
}
