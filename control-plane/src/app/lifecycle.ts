import type { Express } from 'express';
import type { Server as HttpServer } from 'node:http';
import type Database from 'better-sqlite3';
import logger from '../infrastructure/logging';
import type { RconManager } from '../integrations/rcon';
import type { RedisClient } from '../infrastructure/redis';

const REDIS_QUIT_TIMEOUT_MS = 2000;

async function runShutdownTask(
  component: string,
  task: () => void | Promise<void>
): Promise<boolean> {
  try {
    await task();
    return true;
  } catch (err) {
    logger.error({ err, component }, '[process] shutdown task failed');
    return false;
  }
}

function closeHttpServer(server: HttpServer): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function closeRconConnections(rcon: RconManager): Promise<void> {
  const summary = await rcon.shutdownAll();
  if (summary.failed > 0) {
    throw new Error(`RCON shutdown left ${summary.failed} of ${summary.total} sockets unconfirmed`);
  }
}

/** `quit` waits for a reply, so a Redis that is gone or silent must not hold up the shutdown. */
async function closeRedisClient(client: RedisClient): Promise<void> {
  if (!client?.isOpen) return;
  if (client.isReady) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const patience = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), REDIS_QUIT_TIMEOUT_MS);
    });
    const finished = await Promise.race([client.quit().then(() => true as const), patience]);
    clearTimeout(timer);
    if (finished) return;
  }
  client.destroy();
}

function listenForHttpRequests(app: Express, port: number): Promise<HttpServer> {
  return new Promise((resolve, reject) => {
    // Express hands a listen error, such as a busy port, to this callback.
    const server = app.listen(port, (error?: Error) => {
      if (error) {
        reject(error);
        return;
      }
      const address = server.address();
      const actualPort = address && typeof address === 'object' ? address.port : port;
      logger.info({ port: actualPort }, 'Server is running');
      resolve(server);
    });
  });
}

function createShutdownHandler(
  server: HttpServer,
  dependencies: { db: Database.Database; rcon: RconManager; redisClient: RedisClient }
): (signal: string) => Promise<void> {
  const shutdownTimeoutMs = 15_000;
  let shutdownStarted = false;
  return async (signal: string) => {
    if (shutdownStarted) {
      logger.error({ signal }, '[process] second shutdown signal received; forcing exit');
      server.closeAllConnections();
      process.exit(1);
    }
    shutdownStarted = true;
    logger.info({ signal }, '[process] received, shutting down...');
    const shutdownDeadline = setTimeout(() => {
      logger.error(
        { timeout_ms: shutdownTimeoutMs },
        '[process] graceful shutdown timed out; forcing exit'
      );
      server.closeAllConnections();
      process.exit(1);
    }, shutdownTimeoutMs);
    const [httpClosed, rconClosed] = await Promise.all([
      runShutdownTask('http', () => closeHttpServer(server)),
      runShutdownTask('rcon', () => closeRconConnections(dependencies.rcon)),
    ]);
    const redisClosed = await runShutdownTask('redis', () =>
      closeRedisClient(dependencies.redisClient)
    );
    const databaseClosed = await runShutdownTask('database', () => {
      dependencies.db.close();
    });
    clearTimeout(shutdownDeadline);
    process.exit(httpClosed && rconClosed && redisClosed && databaseClosed ? 0 : 1);
  };
}

export function startPanelApp(
  app: Express,
  port: number,
  dependencies: { db: Database.Database; rcon: RconManager; redisClient: RedisClient }
): void {
  void (async () => {
    const server = await listenForHttpRequests(app, port);
    const shutdown = createShutdownHandler(server, dependencies);
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
  })().catch((err: unknown) => {
    logger.error({ err }, 'Fatal startup error');
    process.exit(1);
  });
}

export function registerUnhandledRejectionHandler(nodeEnv: string): void {
  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, '[process] unhandled promise rejection');
    if (nodeEnv === 'production') {
      process.exitCode = 1;
      setImmediate(() => process.exit(1));
    }
  });
}

/** Names the relaxed defaults a non-production start uses, so a deployment cannot miss them. */
export function developmentModeWarning(nodeEnv: string): string | null {
  if (nodeEnv === 'production' || nodeEnv === 'test') return null;
  return (
    `[security] NODE_ENV is "${nodeEnv || 'unset'}", not "production": a temporary session ` +
    'secret and in-memory sessions are allowed, cookies are not marked Secure, stored RCON ' +
    'passwords may be unencrypted, and RCON_SECRET_KEY and REDIS_URL are not required. ' +
    'Set NODE_ENV=production for any deployment.'
  );
}
