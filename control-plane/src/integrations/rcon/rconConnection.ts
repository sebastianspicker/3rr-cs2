/** Stateless RCON connection construction, authentication, and command timeouts. */
import {
  decryptRconSecret,
  RconSecretDecryptError,
} from '../../infrastructure/credentials/rconCredential';
import logger from '../../infrastructure/logging';
import { resolveServerHost } from './networkValidation';
import { RconAuthRejectedError, RconClient } from './rconClient';
import { RconCancelledError, RconDeadlineError, RconTimeoutError } from './rconErrors';
import type { RconScheduledTaskContext } from './rconScheduler';
import { errorMessage, type RconConnectFailure, type ServerInfo } from './rconTypes';

export interface AuthenticatedRconConnection {
  conn: RconClient;
  resolvedHost: string;
}

interface CreateConnectionOptions {
  serverId: string;
  server: Omit<ServerInfo, 'id'>;
  encryptedPassword: string;
  authTimeoutMs: number;
  shouldAbort: () => boolean;
  trackPendingSocket: (conn: RconClient) => void;
}

function decryptStoredPassword(serverId: string, encryptedPassword: string): string {
  try {
    return decryptRconSecret(encryptedPassword);
  } catch (err) {
    if (err instanceof RconSecretDecryptError) {
      logger.error(
        { server_id: serverId, kind: err.kind },
        '[rcon] stored credential decrypt failed'
      );
    }
    throw err;
  }
}

/** Opens one authenticated connection, trying each checked address within one login timeout. */
export async function createAuthenticatedRconConnection({
  serverId,
  server,
  encryptedPassword,
  authTimeoutMs,
  shouldAbort,
  trackPendingSocket,
}: CreateConnectionOptions): Promise<
  AuthenticatedRconConnection | { failure: RconConnectFailure | 'aborted' }
> {
  const resolved = await resolveServerHost(server.serverIP);
  if ('rejection' in resolved) {
    logger.warn(
      { server_id: serverId, serverIP: server.serverIP, reason: resolved.rejection },
      '[rcon] connect refused: no usable server address'
    );
    return { failure: resolved.rejection === 'unresolved' ? 'unresolved' : 'blocked' };
  }

  const password = decryptStoredPassword(serverId, encryptedPassword);
  const endsAt = Date.now() + authTimeoutMs;
  for (const [index, host] of resolved.addresses.entries()) {
    if (shouldAbort()) return { failure: 'aborted' };
    const conn = new RconClient({ host, port: server.serverPort });
    const share = (endsAt - Date.now()) / (resolved.addresses.length - index);
    logger.info({ server_id: serverId, host, port: server.serverPort }, '[rcon] connecting');
    try {
      const login = conn.authenticate(password);
      trackPendingSocket(conn);
      await withTimeout(login, Math.max(1, share), 'RCON authentication timed out');
      logger.info({ server_id: serverId }, '[rcon] authenticated');
      return { conn, resolvedHost: host };
    } catch (err) {
      conn.connection.destroy();
      logger.error(
        { server_id: serverId, host, message: errorMessage(err) },
        '[rcon] login failed'
      );
      // The server answered; another address of the same server would refuse as well.
      if (err instanceof RconAuthRejectedError) return { failure: 'auth_rejected' };
    }
  }
  return { failure: shouldAbort() ? 'aborted' : 'unreachable' };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function executeRconCommandWithTimeout(
  conn: RconClient,
  command: string,
  options: {
    timeoutMs: number;
    deadlineAt: number;
    signal?: AbortSignal;
    isManagedConnection: () => boolean;
    onSent: () => void;
  }
): Promise<string> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abortListener: (() => void) | undefined;
  try {
    if (options.signal?.aborted) throw new RconCancelledError();
    const remaining = options.deadlineAt - Date.now();
    if (remaining <= 0) throw new RconDeadlineError();
    options.onSent();
    const execution = conn.execute(command);
    const deadlineWins = remaining <= options.timeoutMs;
    const effectiveTimeoutMs = Math.min(options.timeoutMs, remaining);
    return await Promise.race([
      execution,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          destroyCurrentConnection(conn, options.isManagedConnection);
          reject(deadlineWins ? new RconDeadlineError('unknown') : new RconTimeoutError());
        }, effectiveTimeoutMs);
      }),
      ...(options.signal
        ? [
            new Promise<never>((_, reject) => {
              abortListener = () => {
                destroyCurrentConnection(conn, options.isManagedConnection);
                reject(new RconCancelledError('unknown'));
              };
              options.signal?.addEventListener('abort', abortListener, { once: true });
            }),
          ]
        : []),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (options.signal && abortListener) {
      options.signal.removeEventListener('abort', abortListener);
    }
  }
}

export async function executeRconHeartbeatWithTimeout(
  conn: RconClient,
  timeoutMs: number,
  context: RconScheduledTaskContext
): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    context.throwIfUnavailable();
    const remaining = context.deadlineAt - Date.now();
    context.markSent();
    const deadlineWins = remaining <= timeoutMs;
    await Promise.race([
      conn.execute('status'),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              deadlineWins ? new RconDeadlineError('unknown') : new Error('Heartbeat timed out')
            ),
          Math.max(0, Math.min(timeoutMs, remaining))
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export function waitBeforeSend<T>(
  promise: Promise<T>,
  deadlineAt?: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(new RconCancelledError());
  }
  if (deadlineAt === undefined && !signal) return promise;
  const remaining = deadlineAt === undefined ? undefined : deadlineAt - Date.now();
  if (remaining !== undefined && remaining <= 0) {
    void promise.catch(() => undefined);
    return Promise.reject(new RconDeadlineError());
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer =
      remaining === undefined
        ? undefined
        : setTimeout(() => {
            finish(() => reject(new RconDeadlineError()));
          }, remaining);
    const onAbort = () => finish(() => reject(new RconCancelledError()));
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      callback();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    void promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error))
    );
  });
}

function destroyCurrentConnection(conn: RconClient, isManagedConnection: () => boolean): void {
  try {
    if (isManagedConnection()) conn.connection.destroy();
  } catch {
    // Best-effort timeout cleanup.
  }
}
