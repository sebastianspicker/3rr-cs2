/** Registers authenticated self-service password changes. */
import type { RequestHandler, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import logger from '../../../infrastructure/logging';
import { makeRateLimitStore, type RedisClient } from '../../../infrastructure/redis';
import type { createAuthRepository } from '../../auth/repository';
import { startUserSession } from '../../auth/session';
import type { UserPersistence } from './persistence';
import { hashPassword, NewPasswordSchema, verifyPassword } from '../../auth/passwords';

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: NewPasswordSchema,
});

export function registerPasswordRoutes(
  router: Router,
  isAuthenticated: RequestHandler,
  { updateUserPassword }: UserPersistence,
  findSessionUser: ReturnType<typeof createAuthRepository>['findSessionUser'],
  redisClient: RedisClient
): void {
  // The current password can be guessed here as at login, so limit the attempts per account.
  const attemptLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    skipSuccessfulRequests: true,
    // Only a wrong current password is a guess.
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    message: { error: 'Too many password attempts; try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.session.user?.id}`,
    store: makeRateLimitStore(redisClient, 'change-password'),
  });

  router.post('/api/users/change-password', isAuthenticated, attemptLimiter, async (req, res) => {
    const parseResult = ChangePasswordSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res
        .status(400)
        .json({ error: parseResult.error.issues[0]?.message ?? 'Invalid input' });
    }

    const { currentPassword, newPassword } = parseResult.data;
    const user = findSessionUser(req.session.user?.id ?? 0);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const matches = await verifyPassword(currentPassword, user.password);
    if (matches === null) return res.status(500).json({ error: 'Internal server error' });
    if (!matches) {
      logger.warn({ userId: user.id, ip: req.ip }, '[users] wrong current password');
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const hashed = await hashPassword(newPassword);
    if (hashed === null) return res.status(500).json({ error: 'Internal server error' });

    // Hashing takes a moment; a reset by an administrator in that time wins.
    if (!updateUserPassword(user.id, hashed, user.password)) {
      return res.status(409).json({ error: 'The password was changed meanwhile. Sign in again.' });
    }
    logger.info({ userId: user.id }, '[users] password changed');
    // Every other session fails revalidation; this one moves to a new id, so a copied cookie
    // stops working as well.
    const { csrfToken, signedInAt } = req.session;
    try {
      await startUserSession(req, { ...user, password: hashed }, { csrfToken, signedInAt });
    } catch (err) {
      logger.error({ err, userId: user.id }, '[users] session renewal failed');
      return res.status(200).json({ message: 'Password updated', signed_out: true });
    }
    return res.status(200).json({ message: 'Password updated' });
  });
}
