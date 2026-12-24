/** Per-server heartbeat serialization, recovery backoff, and timer ownership. */
import logger from '../../infrastructure/logging';
import { executionContext } from '../../shared/executionContext';
import { executeRconHeartbeatWithTimeout } from './rconConnection';
import type { RconCommandExecutor } from './rconCommandExecutor';
import type { RconScheduledTaskContext } from './rconScheduler';
import type { RconSocketRegistry } from './rconSocketRegistry';
import type { RconExecutionOptions } from './rconTypes';

interface RconHeartbeatOptions {
  intervalMs: number;
  maxIntervalMs: number;
  timeoutMs: number;
  /** False once the server is removed or the panel shuts down. */
  isActive: (serverId: string) => boolean;
  createDeadline: () => number;
  reconnect: (serverId: string, options: RconExecutionOptions) => Promise<boolean>;
}

export class RconHeartbeatSupervisor {
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly failures = new Map<string, number>();

  constructor(
    private readonly sockets: RconSocketRegistry,
    private readonly commands: RconCommandExecutor,
    private readonly options: RconHeartbeatOptions
  ) {}

  resetServer(serverId: string): void {
    this.clearRetry(serverId);
    this.failures.delete(serverId);
  }

  stopServer(serverId: string): void {
    this.clearInterval(serverId);
    this.clearRetry(serverId);
  }

  stopAll(): void {
    this.sockets.stopAllHeartbeatIntervals();
    for (const retryTimer of this.retryTimers.values()) clearTimeout(retryTimer);
    this.retryTimers.clear();
  }

  start(serverId: string, intervalMs = this.options.intervalMs): void {
    const details = this.sockets.getDetails(serverId);
    if (!details) return;
    this.stopServer(serverId);
    // Timers outlive the request that may have started them; keep its context out.
    details.heartbeatInterval = executionContext.exit(() =>
      setInterval(() => {
        void this.send(serverId).catch((error) => {
          logger.error({ server_id: serverId, err: error }, '[heartbeat] Interval check failed');
        });
      }, intervalMs)
    );
  }

  /** Keeps trying in the background after a failed connection attempt. */
  retryLater(serverId: string, minimumDelayMs = 0): void {
    this.scheduleRetry(serverId, Math.max(this.backoff(serverId), minimumDelayMs));
  }

  send(serverId: string, deadlineAt = this.options.createDeadline()): Promise<void> {
    if (!this.options.isActive(serverId)) return Promise.resolve();
    return this.commands.heartbeat(serverId, deadlineAt, (context) => this.run(serverId, context));
  }

  private async run(serverId: string, context: RconScheduledTaskContext): Promise<void> {
    if (!this.options.isActive(serverId)) return;
    context.throwIfUnavailable();
    const connection = this.sockets.get(serverId);
    let failure: unknown = new Error('RCON connection is not writable');
    if (connection?.connection.writable) {
      try {
        await executeRconHeartbeatWithTimeout(connection, this.options.timeoutMs, context);
        this.markSuccess(serverId);
        return;
      } catch (error) {
        failure = error;
      }
    }
    // A connection that replaced the checked one in the meantime has its own heartbeat.
    const current = this.sockets.get(serverId);
    if (current && current !== connection) return;
    await this.recover(serverId, failure, context);
  }

  private markSuccess(serverId: string): void {
    const details = this.sockets.getDetails(serverId);
    if (!details) return;
    details.connected = true;
    if (this.failures.delete(serverId)) this.start(serverId);
  }

  private async recover(
    serverId: string,
    error: unknown,
    context: RconScheduledTaskContext
  ): Promise<void> {
    if (!this.options.isActive(serverId)) return;
    logger.warn({ server_id: serverId, err: error }, '[heartbeat] Error, reconnecting');
    const details = this.sockets.getDetails(serverId);
    if (details) details.connected = false;
    this.failures.set(serverId, Math.min((this.failures.get(serverId) ?? 0) + 1, 30));
    const backoff = this.backoff(serverId);
    if (context.deadlineAt <= Date.now() || context.signal?.aborted) {
      this.scheduleRetry(serverId, backoff);
      return;
    }
    let reconnected = false;
    try {
      reconnected = await this.options.reconnect(serverId, {
        deadlineAt: context.deadlineAt,
        signal: context.signal,
      });
    } catch (reconnectError) {
      logger.error({ server_id: serverId, err: reconnectError }, '[heartbeat] Reconnect failed');
    }
    if (!this.options.isActive(serverId)) return;
    if (reconnected) this.start(serverId, backoff);
    // A failed attempt has usually scheduled its own retry already.
    else if (!this.retryTimers.has(serverId)) this.scheduleRetry(serverId, backoff);
    logger.info(
      { server_id: serverId, backoff_ms: backoff },
      '[heartbeat] Backoff, next check scheduled'
    );
  }

  private backoff(serverId: string): number {
    const failures = this.failures.get(serverId) ?? 0;
    return Math.min(this.options.intervalMs * 2 ** failures, this.options.maxIntervalMs);
  }

  private scheduleRetry(serverId: string, delayMs: number): void {
    this.stopServer(serverId);
    if (!this.options.isActive(serverId)) return;
    const retryTimer = executionContext.exit(() =>
      setTimeout(() => {
        this.retryTimers.delete(serverId);
        void this.send(serverId).catch((error) => {
          logger.error({ server_id: serverId, err: error }, '[heartbeat] Scheduled retry failed');
          this.scheduleRetry(serverId, delayMs);
        });
      }, delayMs)
    );
    this.retryTimers.set(serverId, retryTimer);
  }

  private clearRetry(serverId: string): void {
    clearTimeout(this.retryTimers.get(serverId));
    this.retryTimers.delete(serverId);
  }

  private clearInterval(serverId: string): void {
    const details = this.sockets.getDetails(serverId);
    if (!details) return;
    clearInterval(details.heartbeatInterval);
    details.heartbeatInterval = undefined;
  }
}
