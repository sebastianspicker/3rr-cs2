import { currentExecutionOptions } from '../../shared/executionContext';
import { earliestObservedAt } from '../../shared/observedAt';
/** Authenticated status routes that expose bounded live RCON observations. */
import express from 'express';
import type Database from 'better-sqlite3';
import type { RequestHandler } from 'express';
import { parseServerId } from '../server-access/parseServerId';
import logger from '../../infrastructure/logging';
import {
  connectFailureText,
  parseHostnameResponse,
  parseStatusResponse,
  parseVisibleMaxPlayers,
  type RconManager,
  type RconObservation,
  type RconObservationOptions,
} from '../../integrations/rcon';
import { createServersRepository } from './repository';

interface StatusObservation {
  hostname: string | null;
  map: string | null;
  humanCount: number | null;
  botCount: number | null;
  maxPlayers: number | null;
  successful: number;
  errors: string[];
  observedAt: string | null;
}

export function createStatusRouter(
  db: Database.Database,
  rcon: RconManager,
  isAuthenticated: RequestHandler
): express.Router {
  const router = express.Router();
  const repository = createServersRepository(db);

  const unavailable = (
    serverId: string,
    command: string,
    reason: unknown,
    errors: string[]
  ): void => {
    logger.warn({ server_id: serverId, err: reason }, `[status] RCON ${command} error`);
    errors.push(`${command} unavailable`);
  };

  const applyStatusResult = (
    result: PromiseSettledResult<RconObservation>,
    serverId: string,
    data: StatusObservation
  ): void => {
    if (result.status === 'rejected') {
      unavailable(serverId, 'status', result.reason, data.errors);
      return;
    }
    const parsed = parseStatusResponse(result.value.value);
    if (parsed.map === null && parsed.humans === null) {
      data.errors.push('status unreadable');
      return;
    }
    data.map = parsed.map;
    data.humanCount = parsed.humans;
    data.botCount = parsed.bots;
    data.maxPlayers = parsed.maxPlayers;
    data.successful += 1;
    data.observedAt = earliestObservedAt(data.observedAt, result.value.observedAt);
  };

  const applyHostnameResult = (
    result: PromiseSettledResult<RconObservation>,
    serverId: string,
    data: StatusObservation
  ): void => {
    if (result.status === 'rejected') {
      unavailable(serverId, 'hostname', result.reason, data.errors);
      return;
    }
    const hostname = parseHostnameResponse(result.value.value, '');
    if (!hostname) {
      data.errors.push('hostname unreadable');
      return;
    }
    data.hostname = hostname;
    data.successful += 1;
    data.observedAt = earliestObservedAt(data.observedAt, result.value.observedAt);
  };

  const applyMaxPlayersResult = (
    result: PromiseSettledResult<RconObservation>,
    serverId: string,
    data: StatusObservation
  ): void => {
    if (result.status === 'rejected') {
      unavailable(serverId, 'sv_visiblemaxplayers', result.reason, data.errors);
      return;
    }
    const visible = parseVisibleMaxPlayers(result.value.value);
    // An unset limit is reported as -1; the status answer then has the number.
    if (visible !== null) data.maxPlayers = visible;
    else if (!result.value.value.trim()) {
      data.errors.push('sv_visiblemaxplayers unreadable');
      return;
    }
    data.successful += 1;
    data.observedAt = earliestObservedAt(data.observedAt, result.value.observedAt);
  };

  async function collectStatusObservation(
    serverId: string,
    options: RconObservationOptions
  ): Promise<StatusObservation> {
    const data: StatusObservation = {
      hostname: null,
      map: null,
      humanCount: null,
      botCount: null,
      maxPlayers: null,
      successful: 0,
      errors: [],
      observedAt: null,
    };
    const [statusResult, hostnameResult, cvarResult] = await Promise.allSettled([
      rcon.observeCommand(serverId, 'status', options),
      rcon.observeCommand(serverId, 'hostname', options),
      rcon.observeCommand(serverId, 'sv_visiblemaxplayers', options),
    ]);
    applyStatusResult(statusResult, serverId, data);
    applyHostnameResult(hostnameResult, serverId, data);
    applyMaxPlayersResult(cvarResult, serverId, data);
    return data;
  }

  const observationStatus = (
    data: StatusObservation,
    connection: ReturnType<typeof rcon.getConnectionInfo>
  ) => {
    const failure = connection?.failure ?? null;
    // Without any answer, the reason for the missing connection says more than three commands.
    const error =
      failure && !data.successful ? connectFailureText(failure) : data.errors.join('; ');
    return {
      connected: Boolean(connection?.connected),
      authenticated: Boolean(connection?.authenticated),
      connection_error: failure,
      partial: data.successful > 0 && data.errors.length > 0,
      complete: data.successful === 3,
      observed_at: data.observedAt,
      error: error || null,
    };
  };

  router.get('/api/status/:server_id', isAuthenticated, async (req, res) => {
    const serverId = parseServerId(req.params.server_id);
    if (!serverId) {
      return res.status(404).json({ error: 'Server not found' });
    }

    try {
      const row = repository.findAccessibleServerId(serverId, req.session.user?.id);
      if (!row) {
        return res.status(404).json({ error: 'Server not found' });
      }

      const data = await collectStatusObservation(serverId, {
        ...currentExecutionOptions(),
        refresh: req.query.refresh === '1',
      });

      return res.json({
        hostname: data.hostname,
        map: data.map,
        humans: data.humanCount,
        bots: data.botCount,
        max_players: data.maxPlayers,
        ...observationStatus(data, rcon.getConnectionInfo(serverId)),
      });
    } catch (err) {
      logger.error({ err }, '[status] Error fetching status');
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
