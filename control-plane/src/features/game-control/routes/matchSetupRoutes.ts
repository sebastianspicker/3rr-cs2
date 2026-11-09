/** Match setup endpoints that persist requested state only after input validation. */
import express from 'express';
import type { RconManager } from '../../../integrations/rcon';
import type { RequestHandler } from 'express';
import { parseGameBody } from './matchRouteValidation';
import type { ServerAccess } from '../../server-access/access';
import logger from '../../../infrastructure/logging';
import { SetupGameBodySchema } from './matchContracts';
import type { MatchRepository } from './repository';
import { applySetup, validateSetup, type ValidatedSetup } from './matchSetupService';
import { RconCommandSequenceError, sendGameRouteError } from './gameCommandExecution';
import { createGameRouteFactories } from './gameRouteFactories';
import { createRouteRateLimit } from '../../../shared/routeRateLimit';

const routeRateLimit = createRouteRateLimit();

type GameRouteFactories = ReturnType<typeof createGameRouteFactories>;

async function applySetupAndRecord(
  factories: GameRouteFactories,
  repository: MatchRepository,
  server_id: string,
  setup: ValidatedSetup
): Promise<void> {
  const recordRequest = () =>
    repository.updateRequestedSetup(setup.mapName, setup.gameType, setup.gameMode, server_id);
  try {
    await applySetup(factories, server_id, setup);
  } catch (err) {
    // Same rule as the client: the request counts unless provably nothing was sent.
    const nothingSent =
      err instanceof RconCommandSequenceError &&
      !err.partial &&
      err.executionError?.outcome === 'not_sent';
    if (!nothingSent) recordRequest();
    throw err;
  }
  recordRequest();
}

function registerSetupGameRoute(
  router: express.Router,
  isAuthenticated: RequestHandler,
  access: ServerAccess,
  repository: MatchRepository,
  factories: GameRouteFactories
): void {
  const { requireAuthorizedServerId } = access;

  router.post('/api/setup-game', isAuthenticated, routeRateLimit, async (req, res) => {
    try {
      const server_id = requireAuthorizedServerId(req, res);
      if (!server_id) return;
      const parsedBody = parseGameBody(SetupGameBodySchema, req.body, res);
      if (!parsedBody) return;
      const setup = validateSetup(parsedBody);
      if (typeof setup === 'string') return res.status(400).json({ error: setup });

      const username = req.session?.user?.username ?? 'unknown';
      logger.info(
        {
          user: username,
          action: 'setup-game',
          map: setup.mapName,
          gameType: setup.gameType,
          gameMode: setup.gameMode,
        },
        '[game] action'
      );

      await applySetupAndRecord(factories, repository, server_id, setup);

      return res.status(200).json({
        message: 'Game setup commands sent.',
        setup_state: 'requested',
        observed: false,
        requested_setup: {
          game_type: setup.gameType,
          game_mode: setup.gameMode,
          map: setup.mapName,
        },
      });
    } catch (err) {
      sendGameRouteError(res, err, 'setup-game');
      return;
    }
  });
}

function registerBotRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  factories: GameRouteFactories
): void {
  const { makeSimpleCmdRoute } = factories;

  router.post(
    '/api/scramble-teams',
    isAuthenticated,
    makeSimpleCmdRoute('scramble-teams', 'mp_shuffleteams', 'Team scramble command sent.')
  );
  router.post(
    '/api/kick-all-bots',
    isAuthenticated,
    makeSimpleCmdRoute('kick-all-bots', 'bot_kick all', 'Kick all bots command sent.')
  );
  router.post(
    '/api/add-bot',
    isAuthenticated,
    makeSimpleCmdRoute('add-bot', 'bot_add', 'Add bot command sent.')
  );
  router.post(
    '/api/kill-bots',
    isAuthenticated,
    makeSimpleCmdRoute('kill-bots', 'bot_kill', 'Kill bots command sent.')
  );
}

function registerTeamToggleRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  factories: GameRouteFactories
): void {
  const { makeToggleRoute } = factories;

  router.post(
    '/api/limitteams-toggle',
    isAuthenticated,
    makeToggleRoute('limitteams-toggle', 'mp_limitteams')
  );
  router.post(
    '/api/autoteam-toggle',
    isAuthenticated,
    makeToggleRoute('autoteam-toggle', 'mp_autoteambalance')
  );
  router.post(
    '/api/friendlyfire-toggle',
    isAuthenticated,
    makeToggleRoute('friendlyfire-toggle', 'mp_friendlyfire')
  );
  router.post(
    '/api/autokick-toggle',
    isAuthenticated,
    makeToggleRoute('autokick-toggle', 'mp_autokick')
  );
}

function registerRoundRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  factories: GameRouteFactories
): void {
  const { makeSimpleCmdRoute, makeSequenceRoute } = factories;

  router.post(
    '/api/restart',
    isAuthenticated,
    makeSimpleCmdRoute('restart', 'mp_restartgame 1', 'Restart command sent.')
  );
  router.post(
    '/api/swap-team',
    isAuthenticated,
    makeSimpleCmdRoute('swap-team', 'mp_swapteams', 'Team swap command sent.')
  );
  router.post(
    '/api/pause',
    isAuthenticated,
    makeSimpleCmdRoute('pause', 'css_matchzy_pause', 'Pause command sent.')
  );
  router.post(
    '/api/unpause',
    isAuthenticated,
    makeSimpleCmdRoute('unpause', 'css_matchzy_unpause', 'Unpause command sent.')
  );

  router.post(
    '/api/start-warmup',
    isAuthenticated,
    makeSequenceRoute(
      'start-warmup',
      ['mp_restartgame 1', { cfg: 'warmup.cfg' }],
      'Warmup command sequence sent.'
    )
  );
  router.post(
    '/api/start-knife',
    isAuthenticated,
    makeSequenceRoute(
      'start-knife',
      [{ cfg: 'knife.cfg' }, 'css_matchzy_knife'],
      'Knife round command sequence sent.'
    )
  );
}

export function createMatchSetupRoutes(
  rcon: RconManager,
  isAuthenticated: RequestHandler,
  access: ServerAccess,
  repository: MatchRepository
): express.Router {
  const router = express.Router();
  const factories = createGameRouteFactories(rcon, access);
  registerSetupGameRoute(router, isAuthenticated, access, repository, factories);
  registerBotRoutes(router, isAuthenticated, factories);
  registerTeamToggleRoutes(router, isAuthenticated, factories);
  registerRoundRoutes(router, isAuthenticated, factories);
  return router;
}
