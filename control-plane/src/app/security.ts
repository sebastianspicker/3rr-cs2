import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import { RedisStore } from 'connect-redis';
import logger from '../infrastructure/logging';
import type { RedisClient } from '../infrastructure/redis';
import { loginPageLimiter } from './rateLimits';
import { LONGEST_SIGN_IN_MS, positiveIntegerSetting } from './settings';

const DEFAULT_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const LOGIN_PAGE_SESSION_MAX_AGE_MS = 60 * 60 * 1000;
const weakSessionSecretValues = new Set([
  'change-me',
  'changeme',
  'default',
  'password',
  'secret',
  'session-secret',
  'prod-session-secret',
  'replace-with-a-long-random-secret',
  'do_not_use_change_me',
]);

const hasSingleCharacterClass = (secret: string): boolean =>
  /^[A-Za-z0-9]+$/.test(secret) && (/^[A-Za-z]+$/.test(secret) || /^\d+$/.test(secret));

const hasRepeatedCharacter = (secret: string): boolean =>
  secret.length > 0 && new Set(secret).size === 1;

const hasSequentialDigits = (secret: string): boolean =>
  /^(0123|1234|2345|3456|4567|5678|6789|7890)/.test(secret);

function isStrongSessionSecret(secret: string): boolean {
  if (secret.length < 32) return false;
  return !(
    hasSingleCharacterClass(secret) ||
    hasRepeatedCharacter(secret) ||
    hasSequentialDigits(secret)
  );
}

function resolveSessionSecret(nodeEnv: string): string {
  const configuredSecret = process.env.SESSION_SECRET;
  if (configuredSecret) return configuredSecret;
  if (nodeEnv === 'test') return 'test-session-secret';
  if (nodeEnv === 'production') throw new Error('SESSION_SECRET must be set in production');
  const generatedSecret = crypto.randomBytes(32).toString('hex');
  logger.warn('[security] SESSION_SECRET not set; generated a temporary secret for this process.');
  return generatedSecret;
}

function validateProductionSessionSecret(secret: string, nodeEnv: string): void {
  if (nodeEnv !== 'production') return;
  const normalized = secret.trim();
  if (weakSessionSecretValues.has(normalized.toLowerCase()) || !isStrongSessionSecret(normalized)) {
    throw new Error(
      'SESSION_SECRET must be a strong secret in production (32+ chars, not a placeholder, and not trivially guessable)'
    );
  }
}

function configureTrustProxy(app: Express): void {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) return;
  let setting: boolean | number | string = raw;
  if (raw === 'true') setting = 1;
  else if (raw === 'false') setting = false;
  // Only a plain number is a hop count: `10.0.0.0/8` is a network, not ten proxies.
  else if (/^\d+$/.test(raw)) setting = Number(raw) || false;
  try {
    app.set('trust proxy', setting);
  } catch (cause) {
    throw new Error(
      'TRUST_PROXY must be true, false, a hop count, or a comma-separated list of addresses or networks',
      { cause }
    );
  }
}

const SAME_SITE_VALUES = ['strict', 'lax', 'none'] as const;

function resolveCookieSettings(app: Express, nodeEnv: string) {
  const sameSiteRaw = process.env.SESSION_COOKIE_SAMESITE?.trim().toLowerCase() || 'strict';
  let sameSite = SAME_SITE_VALUES.find((value) => value === sameSiteRaw);
  if (!sameSite) throw new Error('SESSION_COOKIE_SAMESITE must be strict, lax, or none');
  const secureRaw = process.env.SESSION_COOKIE_SECURE?.trim() || String(nodeEnv === 'production');
  if (secureRaw !== 'true' && secureRaw !== 'false') {
    throw new Error('SESSION_COOKIE_SECURE must be true or false');
  }
  const secure = secureRaw === 'true';
  if (sameSite === 'none' && !secure) {
    sameSite = 'lax';
    logger.warn(
      '[security] SESSION_COOKIE_SAMESITE=none requires secure cookies; using "lax" instead.'
    );
  }
  if (secure && nodeEnv === 'production' && !app.get('trust proxy')) {
    logger.warn(
      '[session] Secure cookies are enabled. Set TRUST_PROXY when running behind a reverse proxy, or sign-in fails.'
    );
  }
  return { sameSite, secure };
}

function resolveSessionCookieName(): string {
  const raw = process.env.SESSION_COOKIE_NAME || '3rr.sid';
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(raw)) {
    throw new Error('SESSION_COOKIE_NAME may contain only letters, digits, "_", "." and "-"');
  }
  return raw;
}

function createSessionStore(nodeEnv: string, redisClient: RedisClient) {
  if (redisClient) {
    logger.info('[session] Using Redis session store.');
    return new RedisStore({ client: redisClient });
  }
  if (nodeEnv === 'production') throw new Error('REDIS_URL is required in production');
  logger.warn('[session] Using in-memory session store. Set REDIS_URL for production use.');
  return undefined;
}

function createSecurityHeadersMiddleware(nodeEnv: string, secureCookies: boolean) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.locals.cspNonce = nonce;
    const cspHeader = [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}'`,
      "style-src 'self'",
      "font-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      // Over plain HTTP this would send the browser to HTTPS addresses that do not exist.
      ...(secureCookies ? ['upgrade-insecure-requests'] : []),
    ].join('; ');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Content-Security-Policy', cspHeader);
    if (nodeEnv === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    }
    next();
  };
}

const csrfTokensEqual = (expected: unknown, supplied: unknown): boolean => {
  if (typeof expected !== 'string' || typeof supplied !== 'string') return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  if (expectedBuf.length !== suppliedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, suppliedBuf);
};

const shouldEnforceCsrf = (req: Request): boolean => {
  // Routing is case-insensitive and ignores a trailing slash, so compare the same way.
  const routePath = req.path.toLowerCase().replace(/\/+$/, '');
  if (routePath === '/auth/login') return true;
  // Without a signed-in user there is nothing to protect, and Sign out must not fail.
  if (routePath === '/auth/logout') return Boolean(req.session?.user);
  return Boolean(req.session?.user) || Boolean(req.session?.csrfToken);
};

function ensureCsrfToken(req: Request): void {
  // Only the login page needs a token before sign-in; other paths would let any
  // cookie-less request create a stored session.
  const isLoginPage = req.method === 'GET' && req.path === '/';
  if (!req.session.csrfToken && (isLoginPage || req.session.user)) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    // Signing in replaces the session, so the login form's own session can be short.
    if (!req.session.user) req.session.cookie.maxAge = LOGIN_PAGE_SESSION_MAX_AGE_MS;
  }
}

function isSafeHttpMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}

function sendCsrfError(req: Request, res: Response): Response {
  return (req.headers.accept ?? '').includes('text/html')
    ? res.status(403).send('Invalid CSRF token')
    : res.status(403).json({ error: 'Invalid CSRF token' });
}

function installCsrfMiddleware(app: Express): void {
  // The token is generated once per session for the panel's single-user threat model.
  app.use((req, res, next) => {
    if (!req.session) return next();
    ensureCsrfToken(req);
    res.locals.csrfToken = req.session.csrfToken ?? '';
    res.locals.isAdmin = req.session.user?.is_admin === 1;
    next();
  });
  app.use((req, res, next) => {
    if (isSafeHttpMethod(req.method) || !shouldEnforceCsrf(req)) return next();
    const token = req.get('x-csrf-token') || req.body?._csrf;
    if (!csrfTokensEqual(req.session?.csrfToken, token)) return sendCsrfError(req, res);
    return next();
  });
}

/**
 * After a click on another website the browser withholds a strict cookie, and the login page
 * would replace the one of a signed-in user. So no session starts here: the page asks for a
 * click, and that request comes from the panel itself and carries the cookie.
 */
function askAfterForeignLink(req: Request, res: Response, next: NextFunction): void {
  const followedLink =
    req.method === 'GET' &&
    req.get('sec-fetch-site') === 'cross-site' &&
    req.get('sec-fetch-mode') === 'navigate' &&
    !req.path.startsWith('/api/');
  if (!followedLink) return next();
  // One leading slash: "//host" would lead to another website.
  res.render('foreign-link', { target: req.originalUrl.replace(/^[/\\]*/, '/') });
}

export function configureSecurity(
  app: Express,
  nodeEnv: string,
  packageRoot: string,
  redisClient: RedisClient
): void {
  configureTrustProxy(app);
  const sessionSecret = resolveSessionSecret(nodeEnv);
  validateProductionSessionSecret(sessionSecret, nodeEnv);
  const cookieSettings = resolveCookieSettings(app, nodeEnv);
  const sessionCookieName = resolveSessionCookieName();
  const sessionCookieConfig = {
    httpOnly: true,
    sameSite: cookieSettings.sameSite,
    secure: cookieSettings.secure,
    maxAge:
      positiveIntegerSetting('SESSION_MAX_AGE_MS', LONGEST_SIGN_IN_MS) ??
      DEFAULT_SESSION_MAX_AGE_MS,
    path: '/',
  };
  app.set('sessionCookieName', sessionCookieName);
  app.set('sessionCookieConfig', sessionCookieConfig);
  app.use(createSecurityHeadersMiddleware(nodeEnv, cookieSettings.secure));
  app.use(
    express.static(path.join(packageRoot, 'web', 'generated'), {
      maxAge: 0,
      immutable: false,
    })
  );
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // The body comes before CSRF, because the sign-out form carries its token there.
  const bodyLimit = '512kb';
  app.use(express.json({ limit: bodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: bodyLimit, parameterLimit: 100 }));
  app.use(loginPageLimiter(nodeEnv, redisClient));
  if (cookieSettings.sameSite === 'strict') app.use(askAfterForeignLink);
  app.use(
    session({
      name: sessionCookieName,
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      store: createSessionStore(nodeEnv, redisClient),
      cookie: sessionCookieConfig,
    })
  );
  installCsrfMiddleware(app);
}
