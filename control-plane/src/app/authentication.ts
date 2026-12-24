/** Express access-control middleware backed by the current session user. */
import type { Request, Response, NextFunction } from 'express';
import type { SessionData } from 'express-session';
import type Database from 'better-sqlite3';
import logger from '../infrastructure/logging';
import { createAuthRepository, type AuthUserRow } from '../features/auth/repository';
import { credentialFingerprint } from '../shared/credentialFingerprint';
import { LONGEST_SIGN_IN_MS } from './settings';

function rejectUnauthenticated(req: Request, res: Response): void {
  const acceptHeader = req.headers.accept;
  if (acceptHeader?.includes('text/html')) {
    res.redirect('/');
  } else {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

/** Whether the session still belongs to this user: same password, and not signed in for too long. */
export function isCurrentSession(session: Partial<SessionData>, user: AuthUserRow): boolean {
  // Sessions from before `signedInAt` existed start their clock now.
  const tooOld = Date.now() - (session.signedInAt ?? Date.now()) > LONGEST_SIGN_IN_MS;
  return !tooOld && session.user?.credential === credentialFingerprint(user.password);
}

export function createAuthentication(db: Database.Database) {
  const repository = createAuthRepository(db);

  function isAuthenticated(req: Request, res: Response, next: NextFunction): void {
    const sessionUser = req.session.user;
    if (!sessionUser) {
      rejectUnauthenticated(req, res);
      return;
    }

    const user = repository.findSessionUser(sessionUser.id);
    req.session.signedInAt ??= Date.now();
    // A password change elsewhere invalidates every session holding the old fingerprint.
    if (!user || !isCurrentSession(req.session, user)) {
      req.session.destroy((err) => {
        if (err) {
          logger.warn({ err, userId: sessionUser.id }, '[auth] stale session destroy failed');
        }
        rejectUnauthenticated(req, res);
      });
      return;
    }

    if (sessionUser.username !== user.username || sessionUser.is_admin !== user.is_admin) {
      req.session.user = { ...sessionUser, username: user.username, is_admin: user.is_admin };
    }
    next();
  }

  function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!req.session?.user?.is_admin) {
      const acceptHeader = req.headers.accept;
      if (acceptHeader?.includes('text/html')) {
        res.redirect('/servers');
        return;
      }
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  }

  return { isAuthenticated, requireAdmin };
}
