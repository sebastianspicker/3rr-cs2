/** Optional Redis integration for shared sessions and rate-limit storage. */
import { createClient } from 'redis';
import { RedisStore as RateLimitRedisStore } from 'rate-limit-redis';
import logger from './logging';

/** A frozen Redis is noticed after at most both together. */
const LIVENESS = { askEveryMs: 10_000, answerWithinMs: 5_000 };

export function createRedisClient(redisUrl = process.env.REDIS_URL ?? null, liveness = LIVENESS) {
  if (!redisUrl) return null;
  const client = createClient({
    url: redisUrl,
    // Fail at once while disconnected; queued commands would leave requests hanging.
    disableOfflineQueue: true,
    socket: {
      reconnectStrategy: (retries) => Math.min(2 ** retries * 50, 2000),
      // Ends a connection whose handshake gets no reply; there is nothing to ask before that.
      socketTimeout: liveness.askEveryMs + liveness.answerWithinMs,
    },
  });
  client.on('error', (err: unknown) => {
    logger.error({ err }, '[redis] client error');
  });
  replaceWhenFrozen(client, liveness);
  return client;
}

/**
 * A frozen server or a silent network drop keeps the socket open, and a socket timeout starts
 * again with every write. So ask regularly, and connect again when no answer comes; that also
 * rejects the commands that wait for one.
 */
function replaceWhenFrozen(
  client: Pick<ReturnType<typeof createClient>, 'isOpen' | 'isReady' | 'ping' | 'destroy'> & {
    connect(): Promise<unknown>;
  },
  { askEveryMs, answerWithinMs }: typeof LIVENESS
): void {
  let asking = false;
  const ask = async (): Promise<void> => {
    if (asking || !client.isReady) return;
    asking = true;
    const overdue = setTimeout(() => {
      // The shutdown closes the client by itself.
      if (!client.isOpen) return;
      logger.error('[redis] no answer; connecting again');
      client.destroy();
      client.connect().catch((err: unknown) => {
        logger.error({ err }, '[redis] reconnect failed');
      });
    }, answerWithinMs);
    try {
      await client.ping();
    } catch {
      // The connection ended; the client reports that itself.
    } finally {
      clearTimeout(overdue);
      asking = false;
    }
  };
  setInterval(() => void ask(), askEveryMs).unref();
}
export type RedisClient = ReturnType<typeof createRedisClient>;

/**
 * Create a new `RateLimitRedisStore` bound to the shared client.
 * Returns `undefined` when Redis is not configured so rate limiters
 * fall back to the default in-memory store. Every limiter needs its own
 * `name`: limiters sharing a key prefix would share one counter per client.
 */
export function makeRateLimitStore(redisClient: RedisClient, name: string) {
  if (!redisClient) return undefined;
  return new RateLimitRedisStore({
    prefix: `rl:${name}:`,
    sendCommand: (...args: string[]) => redisClient?.sendCommand(args),
  });
}
