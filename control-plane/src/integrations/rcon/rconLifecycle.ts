/** RCON connection lifecycle, removal ownership, and bounded shutdown. */
import logger from '../../infrastructure/logging';
import { executionContext } from '../../shared/executionContext';
import type { RconClient } from './rconClient';
import { createAuthenticatedRconConnection, waitBeforeSend } from './rconConnection';
import { RconCommandExecutor } from './rconCommandExecutor';
import * as limits from './rconConstants';
import { connectFailureText, RconConnectionError } from './rconErrors';
import { RconHeartbeatSupervisor } from './rconHeartbeat';
import { initializeRconConnections } from './rconInitialization';
import { RconObservationCache } from './rconObservationCache';
import { RconSocketRegistry } from './rconSocketRegistry';
import {
  emptyInitSummary,
  type RconConnectFailure,
  type RconConnectionInfo,
  type RconDisconnectResult,
  type RconExecutionOptions,
  type RconInitSummary,
  type RconManagerOptions,
  type RconObservation,
  type RconObservationOptions,
  type RconObservedCommand,
  type RconServerStore,
  type RconShutdownSummary,
  type ServerInfo,
  type ServerRecord,
} from './rconTypes';

/** Pending-socket key for probes, which belong to no stored server. */
const PROBE_ID = 'probe';

interface ConnectionAttempt {
  promise: Promise<boolean>;
  cancelled: boolean;
  /** The attempt that replaces a cancelled one; whoever waits gets its result. */
  replacement?: Promise<boolean>;
}

function positiveOption(name: string, value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new RangeError(`${name} must be an integer between 1 and 2147483647`);
  }
  return value;
}

export class RconConnectionLifecycle {
  private readonly sockets: RconSocketRegistry;
  private readonly heartbeat: RconHeartbeatSupervisor;
  private readonly commands: RconCommandExecutor;
  private readonly observations: RconObservationCache;
  private readonly servers = new Map<string, ServerInfo>();
  private readonly attempts = new Map<string, ConnectionAttempt>();
  private readonly connectFailures = new Map<
    string,
    { reason: RconConnectFailure; pausedUntil: number }
  >();
  private readonly removedServers = new Set<string>();
  private readonly authTimeoutMs: number;
  private readonly startupConcurrency: number;
  readonly commandTimeoutMs: number;
  readonly totalDeadlineMs: number;
  readonly readyPromise: Promise<void>;
  private initSummary: RconInitSummary = emptyInitSummary();
  private shuttingDown = false;

  constructor(
    private readonly store: RconServerStore,
    options: RconManagerOptions = {}
  ) {
    this.authTimeoutMs = positiveOption(
      'authTimeoutMs',
      options.authTimeoutMs,
      limits.DEFAULT_AUTH_TIMEOUT_MS
    );
    this.commandTimeoutMs = positiveOption(
      'commandTimeoutMs',
      options.commandTimeoutMs,
      limits.DEFAULT_COMMAND_TIMEOUT_MS
    );
    this.totalDeadlineMs = positiveOption(
      'totalDeadlineMs',
      options.totalDeadlineMs,
      limits.DEFAULT_TOTAL_DEADLINE_MS
    );
    this.startupConcurrency = positiveOption(
      'startupConcurrency',
      options.startupConcurrency,
      limits.DEFAULT_STARTUP_CONCURRENCY
    );
    this.sockets = new RconSocketRegistry(
      positiveOption(
        'disconnectTimeoutMs',
        options.disconnectTimeoutMs,
        limits.RCON_DISCONNECT_TIMEOUT_MS
      ),
      positiveOption(
        'forceDisconnectTimeoutMs',
        options.forceDisconnectTimeoutMs,
        limits.RCON_FORCE_DISCONNECT_TIMEOUT_MS
      ),
      (serverId) => this.observations?.invalidateServer(serverId)
    );
    this.commands = this.createCommandExecutor(options);
    this.observations = this.createObservationCache();
    this.heartbeat = this.createHeartbeat(options);
    this.readyPromise = this.init();
  }

  private createCommandExecutor(options: RconManagerOptions): RconCommandExecutor {
    return new RconCommandExecutor({
      sockets: this.sockets,
      commandTimeoutMs: this.commandTimeoutMs,
      maxQueuedPerServer: positiveOption(
        'maxQueuedPerServer',
        options.maxQueuedPerServer,
        limits.DEFAULT_MAX_QUEUED_PER_SERVER
      ),
      maxQueuedGlobal: positiveOption(
        'maxQueuedGlobal',
        options.maxQueuedGlobal,
        limits.DEFAULT_MAX_QUEUED_GLOBAL
      ),
      getConnection: (serverId, executionOptions) =>
        this.getCommandConnection(serverId, executionOptions),
      invalidate: (serverId) => this.observations.invalidateServer(serverId),
    });
  }

  private createObservationCache(): RconObservationCache {
    return new RconObservationCache(
      (serverId, command, deadlineAt, signal, markSent) =>
        this.commands.execute(
          serverId,
          command,
          { deadlineAt, signal, classification: 'observation' },
          markSent
        ),
      () => this.createDeadline(),
      limits.OBSERVATION_CACHE_TTL_MS
    );
  }

  private createHeartbeat(options: RconManagerOptions): RconHeartbeatSupervisor {
    return new RconHeartbeatSupervisor(this.sockets, this.commands, {
      intervalMs: positiveOption(
        'heartbeatIntervalMs',
        options.heartbeatIntervalMs,
        limits.HEARTBEAT_INTERVAL_MS
      ),
      maxIntervalMs: positiveOption(
        'maxHeartbeatIntervalMs',
        options.maxHeartbeatIntervalMs,
        limits.MAX_HEARTBEAT_INTERVAL_MS
      ),
      timeoutMs: positiveOption(
        'heartbeatTimeoutMs',
        options.heartbeatTimeoutMs,
        limits.HEARTBEAT_TIMEOUT_MS
      ),
      isActive: (serverId) => this.servers.has(serverId) && !this.shouldAbortConnection(serverId),
      createDeadline: () => this.createDeadline(),
      reconnect: (serverId, executionOptions) => this.reconnect(serverId, executionOptions),
    });
  }

  getInitSummary(): RconInitSummary {
    return { ...this.initSummary, errors: [...this.initSummary.errors] };
  }

  async init(): Promise<void> {
    this.initSummary = emptyInitSummary();
    this.initSummary = await initializeRconConnections({
      store: this.store,
      hasConnection: (serverId) => this.sockets.has(serverId),
      rememberServer: (server) => this.rememberServer(server),
      connect: async (serverId) => {
        // A command may have tried this server already while it waited for its turn.
        const paused = this.pausedFailure(serverId);
        if (paused) return connectFailureText(paused);
        if (await this.reconnect(serverId)) return null;
        const reason = this.connectFailures.get(serverId)?.reason;
        return reason ? connectFailureText(reason) : 'RCON initialization failed';
      },
      concurrency: this.startupConcurrency,
    });
  }

  /** Connects on an operator's request, with the current address and password. */
  async connectServer(server: ServerRecord): Promise<boolean> {
    const serverId = String(server.id);
    const removalStillOwnsConnection =
      this.sockets.has(serverId) ||
      this.attempts.has(serverId) ||
      this.sockets.hasPending(serverId);
    if (this.removedServers.has(serverId) && removalStillOwnsConnection) return false;

    this.removedServers.delete(serverId);
    this.connectFailures.delete(serverId);
    this.heartbeat.resetServer(serverId);
    this.rememberServer(server);
    // An attempt that is already running may use the previous address or password.
    const running = this.attempts.get(serverId);
    if (running) {
      running.cancelled = true;
      for (const conn of this.sockets.pendingForServer(serverId)) conn.connection.destroy();
      running.replacement = running.promise.catch(() => false).then(() => this.reconnect(serverId));
      return running.replacement;
    }
    return this.reconnect(serverId);
  }

  /** Tries a login without storing anything. Returns the reason if it fails. */
  async probeServer(server: Omit<ServerRecord, 'id'>): Promise<RconConnectFailure | null> {
    const result = await createAuthenticatedRconConnection({
      serverId: PROBE_ID,
      server,
      encryptedPassword: server.rconPassword,
      authTimeoutMs: this.authTimeoutMs,
      shouldAbort: () => this.shuttingDown,
      trackPendingSocket: (connection) => this.sockets.trackPending(PROBE_ID, connection),
    });
    if ('failure' in result) return result.failure === 'aborted' ? 'unreachable' : result.failure;
    result.conn.connection.destroy();
    return null;
  }

  createDeadline(): number {
    return Date.now() + this.totalDeadlineMs;
  }

  executeCommand(
    serverId: string,
    command: string,
    options: RconExecutionOptions = {}
  ): Promise<string> {
    const classification = options.classification ?? 'mutation';
    return this.commands.execute(serverId, command, {
      deadlineAt: this.executionDeadline(options.deadlineAt),
      signal: options.signal,
      classification,
    });
  }

  observeCommand(
    serverId: string,
    command: RconObservedCommand,
    options: RconObservationOptions = {}
  ): Promise<RconObservation> {
    return this.observations.observe(serverId, command, {
      ...options,
      deadlineAt:
        options.deadlineAt === undefined ? undefined : this.executionDeadline(options.deadlineAt),
    });
  }

  async disconnectRcon(serverId: string): Promise<RconDisconnectResult> {
    this.heartbeat.stopServer(serverId);
    return this.sockets.disconnect(serverId);
  }

  getConnectionInfo(serverId: string): RconConnectionInfo | null {
    const failure = this.connectFailures.get(serverId)?.reason ?? null;
    const connection = this.sockets.getConnectionInfo(serverId);
    if (connection) return { ...connection, failure };
    const server = this.servers.get(serverId);
    if (!server || !failure) return null;
    return {
      host: server.serverIP,
      port: server.serverPort,
      connected: false,
      authenticated: false,
      failure,
    };
  }

  async removeServer(serverId: string): Promise<RconDisconnectResult> {
    this.removedServers.add(serverId);
    this.servers.delete(serverId);
    this.connectFailures.delete(serverId);
    this.commands.cancelServer(serverId);
    this.observations.invalidateServer(serverId);
    this.heartbeat.resetServer(serverId);
    const pendingConnections = this.sockets.pendingForServer(serverId);
    const [managedResult, ...pendingResults] = await Promise.all([
      this.disconnectRcon(serverId),
      ...pendingConnections.map((connection) => this.sockets.destroyPending(serverId, connection)),
    ]);
    const failedResult = [managedResult, ...pendingResults].find((result) => !result.closed);
    if (failedResult) {
      throw new Error(
        `RCON cleanup did not confirm closure for server ${serverId}: ${failedResult.state}`
      );
    }
    if (managedResult.state === 'absent' && pendingResults.length > 0) {
      return { server_id: serverId, state: 'closed', closed: true };
    }
    return managedResult;
  }

  async shutdownAll(): Promise<RconShutdownSummary> {
    logger.info('[rcon] Shutting down all connections...');
    this.shuttingDown = true;
    this.commands.shutdown();
    this.observations.clear();
    this.heartbeat.stopAll();
    const pendingClosures = this.sockets
      .pendingEntries()
      .map(([connection, pending]) => this.sockets.destroyPending(pending.serverId, connection));
    const storedClosures = this.sockets
      .managedServerIds()
      .map((serverId) => this.disconnectRcon(serverId));
    const results = await Promise.all([...pendingClosures, ...storedClosures]);
    const summary: RconShutdownSummary = {
      total: results.length,
      closed: results.filter((result) => result.closed).length,
      failed: results.filter((result) => !result.closed).length,
      results,
    };
    if (summary.failed > 0)
      logger.warn(summary, '[rcon] Shutdown completed with unconfirmed cleanup');
    else logger.info(summary, '[rcon] All connections closed.');
    return summary;
  }

  private rememberServer(server: ServerInfo): void {
    this.servers.set(String(server.id), {
      id: server.id,
      serverIP: server.serverIP,
      serverPort: server.serverPort,
    });
  }

  /** One attempt per server at a time. It ignores its callers' limits; each caller keeps its own. */
  private reconnect(serverId: string, options: RconExecutionOptions = {}): Promise<boolean> {
    let attempt = this.attempts.get(serverId);
    if (!attempt) {
      const started: ConnectionAttempt = { promise: Promise.resolve(false), cancelled: false };
      // The connection outlives the request that needs it; keep that request's context out.
      started.promise = executionContext
        .exit(() => this.attemptConnection(serverId, started))
        .finally(() => this.attempts.delete(serverId));
      this.attempts.set(serverId, started);
      attempt = started;
    }
    const current = attempt;
    const result = current.promise.then(
      (connected) => current.replacement ?? connected,
      (error: unknown) => current.replacement ?? Promise.reject(error)
    );
    return waitBeforeSend(result, options.deadlineAt, options.signal);
  }

  private async attemptConnection(serverId: string, attempt: ConnectionAttempt): Promise<boolean> {
    const shouldAbort = () => attempt.cancelled || this.shouldAbortConnection(serverId);
    const server = this.servers.get(serverId);
    if (!server || shouldAbort()) return false;
    const { closed } = await this.disconnectRcon(serverId);
    if (shouldAbort()) return false;
    if (!closed) return this.connectionFailed(serverId, 'unreachable');

    // Fetch the password on every connection attempt; server state never caches secrets.
    const encryptedPassword = this.store.getRconPassword(server.id);
    if (!encryptedPassword) {
      logger.error({ server_id: serverId }, '[rcon] No password found in DB');
      return false;
    }
    const result = await createAuthenticatedRconConnection({
      serverId,
      server,
      encryptedPassword,
      authTimeoutMs: this.authTimeoutMs,
      shouldAbort,
      trackPendingSocket: (connection) => this.sockets.trackPending(serverId, connection),
    });
    if ('failure' in result) {
      return result.failure === 'aborted' ? false : this.connectionFailed(serverId, result.failure);
    }
    const { conn } = result;
    if (shouldAbort()) {
      conn.connection.destroy();
      return false;
    }
    if (!this.isUsableConnection(conn)) return this.connectionFailed(serverId, 'unreachable');
    this.connectFailures.delete(serverId);
    this.sockets.store(serverId, server, result);
    this.heartbeat.start(serverId);
    return true;
  }

  /** Remembers why, pauses commands for a moment, and keeps trying in the background. */
  private connectionFailed(serverId: string, reason: RconConnectFailure): false {
    const answered = reason === 'auth_rejected';
    const pauseMs = answered ? limits.AUTH_REJECTED_PAUSE_MS : limits.UNREACHABLE_PAUSE_MS;
    this.connectFailures.set(serverId, { reason, pausedUntil: Date.now() + pauseMs });
    this.heartbeat.retryLater(serverId, answered ? pauseMs : 0);
    return false;
  }

  /** The reason of the last failure while no new attempt should be made. */
  private pausedFailure(serverId: string): RconConnectFailure | null {
    const failure = this.connectFailures.get(serverId);
    const paused = failure && failure.pausedUntil > Date.now() && !this.attempts.has(serverId);
    return paused ? failure.reason : null;
  }

  private async getCommandConnection(
    serverId: string,
    options: RconExecutionOptions
  ): Promise<RconClient> {
    this.throwIfRemoved(serverId);
    if (!this.servers.has(serverId)) throw new Error(`Unknown server_id: ${serverId}`);
    let connection = this.sockets.get(serverId);
    if (!this.isUsableConnection(connection)) {
      const paused = this.pausedFailure(serverId);
      if (paused) throw new RconConnectionError(paused);
      logger.info({ server_id: serverId }, '[rcon] Connection issue, reconnecting');
      await this.reconnect(serverId, options);
      connection = this.sockets.get(serverId);
    }
    this.throwIfRemoved(serverId);
    if (!this.isUsableConnection(connection)) {
      const reason = this.connectFailures.get(serverId)?.reason;
      if (reason) throw new RconConnectionError(reason);
      throw new Error(`No valid connection after reconnect for server ${serverId}`);
    }
    return connection;
  }

  private throwIfRemoved(serverId: string): void {
    if (this.removedServers.has(serverId)) throw new Error(`Server ${serverId} has been removed`);
  }

  private isUsableConnection(connection: RconClient | undefined): connection is RconClient {
    return Boolean(
      connection?.isConnected() && connection.isAuthenticated() && connection.connection.writable
    );
  }

  private shouldAbortConnection(serverId: string): boolean {
    return this.shuttingDown || this.removedServers.has(serverId);
  }

  private executionDeadline(deadlineAt: number | undefined): number {
    if (deadlineAt === undefined) return this.createDeadline();
    if (!Number.isFinite(deadlineAt) || deadlineAt <= 0) {
      throw new TypeError('RCON deadlineAt must be a positive finite timestamp');
    }
    return deadlineAt;
  }
}
