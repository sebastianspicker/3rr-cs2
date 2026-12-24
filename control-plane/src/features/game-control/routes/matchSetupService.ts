/** Converts validated setup choices into an ordered, safe RCON command sequence. */
import { getMapsForMode, mapsConfig } from '../../game-catalog/mapsConfig';
import {
  sanitizeCfgName,
  sanitizeString,
  unsupportedTextProblem,
  MAX_TEAM_NAME_LEN,
} from '../../../integrations/rcon';
import type { createGameRouteFactories } from './gameRouteFactories';
import type { z } from 'zod';
import type { SetupGameBodySchema } from './matchContracts';

type SetupBody = z.infer<typeof SetupGameBodySchema>;

export interface ValidatedSetup {
  gameType: string;
  gameMode: string;
  mapName: string;
  execFile: string;
  engineType: number;
  engineMode: number;
  team1: string;
  team2: string;
}

type ModeConfig = (typeof mapsConfig.gameTypes)[string]['gameModes'][string];

function modeConfig(gameType: string, gameMode: string): ModeConfig | string {
  const type = Object.entries(mapsConfig.gameTypes).find(([name]) => name === gameType)?.[1];
  if (!type) return 'Unknown game type';
  const mode = Object.entries(type.gameModes).find(([name]) => name === gameMode)?.[1];
  return mode ?? 'Unknown game mode';
}

export function validateSetup(body: SetupBody): ValidatedSetup | string {
  const mode = modeConfig(body.game_type, body.game_mode);
  if (typeof mode === 'string') return mode;
  const mapName = body.selectedMap.trim();
  if (!mapName || !/^[a-zA-Z0-9_./-]+$/.test(mapName)) {
    return 'selectedMap contains invalid characters';
  }
  const allowedMaps = getMapsForMode(body.game_type, body.game_mode);
  // Fail closed: a mode with no configured maps must not accept arbitrary paths.
  if (!allowedMaps.length) return 'No maps are configured for this game mode';
  if (!allowedMaps.includes(mapName)) {
    return `selectedMap must be one of: ${allowedMaps.join(', ')}`;
  }
  for (const team of [body.team1, body.team2]) {
    const problem = unsupportedTextProblem(team);
    if (problem) return `Team name: ${problem}`;
  }
  const execFile = sanitizeCfgName(mode.exec);
  if (!execFile) return 'Invalid exec config name';
  return {
    gameType: body.game_type,
    gameMode: body.game_mode,
    mapName,
    execFile,
    engineType: mode.engineType,
    engineMode: mode.engineMode,
    team1: sanitizeString(body.team1, MAX_TEAM_NAME_LEN),
    team2: sanitizeString(body.team2, MAX_TEAM_NAME_LEN),
  };
}

// One sequence, so a failure after the mode cfg reports which commands were already applied.
export async function applySetup(
  { runGameCmdSequence }: ReturnType<typeof createGameRouteFactories>,
  serverId: string,
  setup: ValidatedSetup
): Promise<void> {
  // The Competitive preset is the shared warmup CFG, which must not choose a mode itself.
  const commands = [
    `exec ${setup.execFile}`,
    `game_type ${setup.engineType}`,
    `game_mode ${setup.engineMode}`,
  ];
  if (setup.team1) commands.push(`mp_teamname_1 "${setup.team1}"`);
  if (setup.team2) commands.push(`mp_teamname_2 "${setup.team2}"`);
  commands.push(mapLoadCommand(setup.mapName));
  await runGameCmdSequence(serverId, commands);
}

// CS2 loads Workshop content by file id; `changelevel workshop/<id>/<name>` is a CS:GO form.
function mapLoadCommand(mapName: string): string {
  const workshopId = /^workshop\/(\d+)\//.exec(mapName)?.[1];
  return workshopId ? `host_workshop_map ${workshopId}` : `changelevel ${mapName}`;
}
