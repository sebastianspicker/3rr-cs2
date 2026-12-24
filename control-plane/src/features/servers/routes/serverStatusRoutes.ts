import { currentExecutionOptions } from '../../../shared/executionContext';
import express from 'express';
import type Database from 'better-sqlite3';
import type { RequestHandler } from 'express';
import logger from '../../../infrastructure/logging';
import {
  connectFailureText,
  parseHostnameResponse,
  parseStatusResponse,
  RconDeadlineError,
  RconTimeoutError,
  type RconConnectFailure,
  type RconManager,
  type RconObservationOptions,
} from '../../../integrations/rcon';
import { createServersRepository, type ServerRow } from '../repository';

type ServerListStatus = 'connected' | 'disconnected' | 'unknown' | 'error';
type ServerListStatusSource = 'not_observed' | 'rcon_connection' | 'rcon_hostname';

interface ServerListResult extends ServerRow {
  hostname: string;
  connected: boolean;
  authenticated: boolean;
  connection_error: RconConnectFailure | null;
  status: ServerListStatus;
  observed_at: string | null;
  status_source: ServerListStatusSource;
  timed_out: boolean;
  error: string | null;
  map: string | null;
  humans: number | null;
  bots: number | null;
  max_players: number | null;
}

/** One silent server must not hold up the list for the whole request deadline. */
const PER_SERVER_DEADLINE_MS = 4000;

type HostnameProbeResult =
  | { kind: 'value'; value: string; observedAt: string }
  | { kind: 'error'; error: unknown }
  | { kind: 'timeout' };

export function createServerStatusRoutes(
  db: Database.Database,
  rcon: RconManager,
  isAuthenticated: RequestHandler
): express.Router {
  const router = express.Router();
  const repository = createServersRepository(db);

  function connectionObservation(connection: ReturnType<typeof rcon.getConnectionInfo>) {
    if (!connection) {
      return {
        connected: false,
        authenticated: false,
        connection_error: null,
        status: 'unknown' as const,
        status_source: 'not_observed' as const,
      };
    }
    const { connected, authenticated, failure } = connection;
    return {
      connected,
      authenticated,
      connection_error: failure,
      status: connected && authenticated ? ('unknown' as const) : ('disconnected' as const),
      status_source: 'rcon_connection' as const,
    };
  }

  function initialServerListResult(server: ServerRow): ServerListResult {
    return {
      ...server,
      hostname: '-',
      ...connectionObservation(rcon.getConnectionInfo(String(server.id))),
      observed_at: null,
      timed_out: false,
      error: null,
      map: null,
      humans: null,
      bots: null,
      max_players: null,
    };
  }

  async function probeHostname(
    serverId: string,
    options: RconObservationOptions
  ): Promise<HostnameProbeResult> {
    try {
      const observation = await rcon.observeCommand(serverId, 'hostname', options);
      return { kind: 'value', ...observation };
    } catch (error) {
      return error instanceof RconDeadlineError || error instanceof RconTimeoutError
        ? { kind: 'timeout' }
        : { kind: 'error', error };
    }
  }

  function applyHostnameProbe(
    result: ServerListResult,
    connection: ReturnType<typeof rcon.getConnectionInfo>,
    probe: HostnameProbeResult
  ): ServerListResult {
    result.status_source = 'rcon_hostname';
    result.connection_error = connection?.failure ?? null;
    if (probe.kind === 'timeout') {
      return { ...result, status: 'unknown', timed_out: true, error: 'hostname probe timed out' };
    }
    if (probe.kind === 'error') {
      const message = probe.error instanceof Error ? probe.error.message : String(probe.error);
      logger.warn({ server_id: String(result.id), message }, '[server] RCON hostname error');
      const error = connection?.failure
        ? connectFailureText(connection.failure)
        : 'hostname unavailable';
      return { ...result, status: 'error', error };
    }
    const connected = connection?.connected ?? true;
    const authenticated = connection?.authenticated ?? true;
    return {
      ...result,
      hostname: parseHostnameResponse(typeof probe.value === 'string' ? probe.value : '', '-'),
      connected,
      authenticated,
      status: connected && authenticated ? 'connected' : 'disconnected',
      observed_at: probe.observedAt,
    };
  }

  /** Player numbers for the list; null when the server did not say. */
  async function probePlayers(serverId: string, options: RconObservationOptions) {
    try {
      const { value } = await rcon.observeCommand(serverId, 'status', options);
      const { map, humans, bots, maxPlayers } = parseStatusResponse(value);
      return { map, humans, bots, max_players: maxPlayers };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn({ server_id: serverId, message }, '[server] RCON status error');
      return {};
    }
  }

  async function serverListResult(
    server: ServerRow,
    options: RconObservationOptions
  ): Promise<ServerListResult> {
    const serverId = String(server.id);
    const deadlineAt = Math.min(
      options.deadlineAt ?? Number.POSITIVE_INFINITY,
      Date.now() + PER_SERVER_DEADLINE_MS
    );
    const [probe, players] = await Promise.all([
      probeHostname(serverId, { ...options, deadlineAt }),
      probePlayers(serverId, { ...options, deadlineAt }),
    ]);
    const result = { ...initialServerListResult(server), ...players };
    return applyHostnameProbe(result, rcon.getConnectionInfo(serverId), probe);
  }

  router.get('/api/servers', isAuthenticated, async (req, res) => {
    try {
      const servers = repository.listAccessibleServers(req.session.user?.id);
      const options = { ...currentExecutionOptions(), refresh: req.query.refresh === '1' };
      res.json({
        servers:
          req.query.observe === '0'
            ? servers.map(initialServerListResult)
            : await Promise.all(servers.map((server) => serverListResult(server, options))),
      });
    } catch (err) {
      logger.error({ err }, '[server] list-servers error');
      res.status(500).json({ error: 'An error occurred while fetching servers.' });
    }
  });

  return router;
}
