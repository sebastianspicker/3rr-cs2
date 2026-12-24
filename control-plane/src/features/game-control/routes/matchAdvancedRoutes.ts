/** Validated advanced match operations, kept separate from ordinary setup routes. */
import express from 'express';
import type { RconManager } from '../../../integrations/rcon';
import type { RequestHandler } from 'express';
import { parseGameBody } from './matchRouteValidation';
import type { ServerAccess } from '../../server-access/access';
import logger from '../../../infrastructure/logging';
import { mapsConfig } from '../../game-catalog/mapsConfig';
import {
  MapGroupBodySchema,
  MatchFileBodySchema,
  MatchzyCoachBodySchema,
  MatchzyReadyRequiredBodySchema,
  PlayerSteamId64BodySchema,
  PlayerUserIdBodySchema,
  WorkshopCollectionBodySchema,
  WorkshopMapBodySchema,
} from './matchContracts';
import type { MatchRepository } from './repository';
import { sendGameRouteError } from './gameCommandExecution';
import { createGameRouteFactories } from './gameRouteFactories';
import { createRouteRateLimit } from '../../../shared/routeRateLimit';

const routeRateLimit = createRouteRateLimit();
const KnownMapGroupBodySchema = MapGroupBodySchema.refine(
  ({ group }) => Object.hasOwn(mapsConfig.mapGroups, group),
  { error: (issue) => `Unknown map group: ${(issue.input as { group: string }).group}` }
);

type GameRouteFactories = ReturnType<typeof createGameRouteFactories>;

/** Match rules for the mode that was set up last; everything but Wingman is played 5v5. */
const liveCfg = (repository: MatchRepository, serverId: string): string =>
  repository.findRequestedMode(serverId) === 'wingman' ? 'live_wingman.cfg' : 'live.cfg';

function registerMatchzyFlowRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  repository: MatchRepository,
  factories: GameRouteFactories
): void {
  const { makeSequenceRoute, makeSimpleCmdRoute } = factories;

  router.post(
    '/api/matchzy-match',
    isAuthenticated,
    makeSequenceRoute(
      'matchzy-match',
      (serverId) => [{ cfg: liveCfg(repository, serverId) }, 'css_start'],
      'MatchZy match command sequence sent.'
    )
  );
  router.post(
    '/api/matchzy-practice',
    isAuthenticated,
    makeSimpleCmdRoute('matchzy-practice', 'css_prac', 'MatchZy practice command sent.')
  );
  router.post(
    '/api/matchzy-exitprac',
    isAuthenticated,
    makeSequenceRoute(
      'matchzy-exitprac',
      ['css_exitprac', { cfg: 'warmup.cfg' }],
      'MatchZy exit practice command sequence sent.'
    )
  );
  router.post(
    '/api/matchzy-playout',
    isAuthenticated,
    makeSimpleCmdRoute('matchzy-playout', 'css_playout', 'MatchZy playout toggle sent.')
  );
}

function registerMatchzyOptionRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  factories: GameRouteFactories
): void {
  const { makeBodyCmdRoute, makeSequenceRoute } = factories;

  router.post(
    '/api/matchzy-readyrequired',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'matchzy-readyrequired',
      MatchzyReadyRequiredBodySchema,
      ({ value }) => `css_readyrequired ${value}`,
      ({ value }) => `Ready-required command sent with value ${value}.`
    )
  );

  router.post(
    '/api/matchzy-abort',
    isAuthenticated,
    makeSequenceRoute(
      'matchzy-abort',
      ['css_endmatch', { cfg: 'warmup.cfg' }],
      'MatchZy abort command sequence sent.'
    )
  );

  router.post(
    '/api/matchzy-coach',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'matchzy-coach',
      MatchzyCoachBodySchema,
      // Not a MatchZy command; see SERVER-SETUP.md.
      ({ side }) => `css_matchzy_coach ${side}`,
      ({ side }) => `Coach command sent for ${side.toUpperCase()}.`
    )
  );
}

function registerMatchFileRoute(
  router: express.Router,
  isAuthenticated: RequestHandler,
  access: ServerAccess,
  repository: MatchRepository,
  factories: GameRouteFactories
): void {
  const { requireAuthorizedServerId } = access;
  const { runGameCmdSequence } = factories;

  router.post('/api/matchzy-load-match-file', isAuthenticated, routeRateLimit, async (req, res) => {
    try {
      const server_id = requireAuthorizedServerId(req, res);
      if (!server_id) return;
      const parsedBody = parseGameBody(MatchFileBodySchema, req.body, res);
      if (!parsedBody) return;
      const { filename } = parsedBody;
      logger.info(
        {
          user: req.session?.user?.username ?? 'unknown',
          action: 'matchzy-load-match-file',
          filename,
        },
        '[game] action'
      );
      await runGameCmdSequence(server_id, [
        `exec ${liveCfg(repository, server_id)}`,
        `matchzy_loadmatch ${filename}`,
      ]);
      return res
        .status(200)
        .json({ message: `Load match-file command sequence sent for ${filename}.` });
    } catch (err) {
      sendGameRouteError(res, err, 'matchzy-load-match-file');
      return;
    }
  });
}

function registerPlayerRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  factories: GameRouteFactories
): void {
  const { makeBodyCmdRoute } = factories;

  router.post(
    '/api/player-kick',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'player-kick',
      PlayerUserIdBodySchema,
      ({ userid }) => `kickid ${userid}`,
      ({ userid }) => `Kick command sent for player ${userid}.`
    )
  );

  router.post(
    '/api/player-mute',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'player-mute',
      PlayerSteamId64BodySchema,
      ({ steamid }) => `css_matchzy_mute ${steamid}`,
      ({ steamid }) => `Mute command sent for player ${steamid}.`
    )
  );

  router.post(
    '/api/player-unmute',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'player-unmute',
      PlayerSteamId64BodySchema,
      ({ steamid }) => `css_matchzy_unmute ${steamid}`,
      ({ steamid }) => `Unmute command sent for player ${steamid}.`
    )
  );
}

function registerWorkshopMapRoutes(
  router: express.Router,
  isAuthenticated: RequestHandler,
  factories: GameRouteFactories
): void {
  const { makeBodyCmdRoute } = factories;

  router.post(
    '/api/workshop-map',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'workshop-map',
      WorkshopMapBodySchema,
      ({ workshop_id }) => `host_workshop_map ${workshop_id}`,
      ({ workshop_id }) => `Workshop map load command sent for ${workshop_id}.`
    )
  );

  router.post(
    '/api/set-mapgroup',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'set-mapgroup',
      KnownMapGroupBodySchema,
      ({ group }) => `mp_mapgroupname ${group}`,
      ({ group }) => `Map-group command sent for ${group}.`
    )
  );

  router.post(
    '/api/workshop-collection',
    isAuthenticated,
    routeRateLimit,
    makeBodyCmdRoute(
      'workshop-collection',
      WorkshopCollectionBodySchema,
      ({ collection_id }) => `host_workshop_collection ${collection_id}`,
      ({ collection_id }) => `Workshop collection load command sent for ${collection_id}.`
    )
  );
}

export function createMatchAdvancedRoutes(
  rcon: RconManager,
  isAuthenticated: RequestHandler,
  access: ServerAccess,
  repository: MatchRepository
): express.Router {
  const router = express.Router();
  const factories = createGameRouteFactories(rcon, access);
  registerMatchzyFlowRoutes(router, isAuthenticated, repository, factories);
  registerMatchzyOptionRoutes(router, isAuthenticated, factories);
  registerMatchFileRoute(router, isAuthenticated, access, repository, factories);
  registerPlayerRoutes(router, isAuthenticated, factories);
  registerWorkshopMapRoutes(router, isAuthenticated, factories);
  return router;
}
