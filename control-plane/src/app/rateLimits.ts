import type { Express, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { makeRateLimitStore, type RedisClient } from '../infrastructure/redis';
import { rateLimitClientKey } from '../shared/clientAddress';

function normalizeHealthPath(value: string): string {
  const normalized = value.replace(/\/+$/, '');
  return normalized === '' ? '/' : normalized;
}

const API_REQUESTS_PER_MINUTE = 60;
/** Status, lists and suggestions leave room for match controls inside the shared limit. */
const API_READS_PER_MINUTE = 45;

const isHealthCheck = (req: { path: string; originalUrl: string }): boolean =>
  normalizeHealthPath(req.path) === '/health' ||
  normalizeHealthPath(req.originalUrl.split('?')[0] || req.originalUrl) === '/api/health';

/** Every visit to the login page without a cookie stores a session, so bound those visits. */
export function loginPageLimiter(nodeEnv: string, redisClient: RedisClient): RequestHandler {
  return rateLimit({
    windowMs: 60 * 1000,
    max: nodeEnv === 'test' ? 1000 : 60,
    message: 'Too many requests; slow down.',
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitClientKey,
    skip: (req) => req.path !== '/' || (req.method !== 'GET' && req.method !== 'HEAD'),
    store: makeRateLimitStore(redisClient, 'login-page'),
  });
}

export function configureRateLimits(app: Express, nodeEnv: string, redisClient: RedisClient): void {
  app.use(
    '/auth/login',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 20,
      message: { error: 'Too many login attempts; try again later.' },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: rateLimitClientKey,
      store: makeRateLimitStore(redisClient, 'login'),
    })
  );
  app.use(
    '/api/',
    rateLimit({
      windowMs: 60 * 1000,
      max: nodeEnv === 'test' ? 1000 : API_READS_PER_MINUTE,
      message: { error: 'Too many status requests; controls still work. Try again shortly.' },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: rateLimitClientKey,
      skip: (req) => (req.method !== 'GET' && req.method !== 'HEAD') || isHealthCheck(req),
      store: makeRateLimitStore(redisClient, 'api-read'),
    }),
    rateLimit({
      windowMs: 60 * 1000,
      max: nodeEnv === 'test' ? 1000 : API_REQUESTS_PER_MINUTE,
      message: { error: 'Too many requests; slow down.' },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: rateLimitClientKey,
      skip: isHealthCheck,
      store: makeRateLimitStore(redisClient, 'api'),
    })
  );
  app.post(
    '/api/rcon',
    rateLimit({
      windowMs: 60 * 1000,
      max: nodeEnv === 'test' ? 1000 : 15,
      message: { error: 'Too many RCON commands; slow down.' },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: rateLimitClientKey,
      store: makeRateLimitStore(redisClient, 'rcon'),
    })
  );
}
