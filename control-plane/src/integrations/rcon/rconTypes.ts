/** Shared RCON manager state and dependency contracts. */

export interface ServerRecord {
  id: number;
  serverIP: string;
  serverPort: number;
  rconPassword: string;
}

export interface ServerInfo {
  id: number;
  serverIP: string;
  serverPort: number;
}

/** Port onto persisted server records; implemented by the SQLite infrastructure adapter. */
export interface RconServerStore {
  getRconPassword(serverId: number): string | null;
  listRconServers(): ServerInfo[];
}

export interface ServerDetails {
  host: string;
  port: number;
  connected: boolean;
  authenticated: boolean;
  heartbeatInterval?: ReturnType<typeof setInterval>;
}

/** Why the last connection attempt failed. Only `auth_rejected` is an answer from the server. */
export type RconConnectFailure = 'unreachable' | 'unresolved' | 'blocked' | 'auth_rejected';

export interface RconConnectionInfo {
  host: string;
  port: number;
  connected: boolean;
  authenticated: boolean;
  failure: RconConnectFailure | null;
}

export interface RconManagerOptions {
  authTimeoutMs?: number;
  commandTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  maxHeartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  disconnectTimeoutMs?: number;
  forceDisconnectTimeoutMs?: number;
  totalDeadlineMs?: number;
  maxQueuedPerServer?: number;
  maxQueuedGlobal?: number;
  startupConcurrency?: number;
}

export type RconTaskClassification = 'mutation' | 'observation' | 'heartbeat';

export interface RconExecutionOptions {
  deadlineAt?: number;
  signal?: AbortSignal;
  classification?: RconTaskClassification;
}

export type RconObservedCommand = 'hostname' | 'status' | 'sv_visiblemaxplayers' | 'users';

export interface RconObservationOptions {
  refresh?: boolean;
  deadlineAt?: number;
  signal?: AbortSignal;
}

export interface RconObservation {
  value: string;
  observedAt: string;
}

export type RconExecutionOutcome = 'not_sent' | 'unknown';

export interface RconInitError {
  server_id?: string;
  serverIP?: string;
  message: string;
}

export interface RconInitSummary {
  complete: boolean;
  total: number;
  connected: number;
  failed: number;
  skipped: number;
  errors: RconInitError[];
}

export interface RconDisconnectResult {
  server_id: string;
  state: 'absent' | 'closed' | 'error' | 'no_connection_interface' | 'timeout';
  closed: boolean;
  error?: string;
}

export interface RconShutdownSummary {
  total: number;
  closed: number;
  failed: number;
  results: RconDisconnectResult[];
}

export function emptyInitSummary(): RconInitSummary {
  return { complete: false, total: 0, connected: 0, failed: 0, skipped: 0, errors: [] };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
