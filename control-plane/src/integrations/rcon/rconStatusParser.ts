/** Parses status output defensively because server plugins vary its formatting. */
import { cleanRconField, rconLines } from './rconParserDisplay';

export interface ParsedStatus {
  map: string | null;
  humans: number | null;
  bots: number | null;
  maxPlayers: number | null;
}

function parseMap(lines: string[]): string | null {
  let spawnGroupMap: string | undefined;
  for (const line of lines) {
    const mapLine = /^map[ \t]{0,32}:[ \t]{0,32}(\S+)/i.exec(line);
    if (mapLine?.[1]) return cleanRconField(mapLine[1]) || null;
    // CS2 names the map only in its first spawn group:
    // loaded spawngroup(  1)  : SV:  [1: de_dust2 | main lump | mapload]
    spawnGroupMap ??= /^loaded spawngroup\( {0,8}1\).{0,32}\[1: ([^ |\]]{1,128})/i.exec(line)?.[1];
  }
  return spawnGroupMap ? cleanRconField(spawnGroupMap) || null : null;
}

function parsePlayerCounts(lines: string[]): Omit<ParsedStatus, 'map'> {
  const playerLine = lines.find((line) => line.toLowerCase().startsWith('players')) ?? '';
  const players = /\b(\d{1,5}) humans?, {0,8}(\d{1,5}) bots?/i.exec(playerLine);
  if (!players) return { humans: null, bots: null, maxPlayers: null };
  const maximum = Number(/\((\d{1,5}) max\)/i.exec(playerLine)?.[1] ?? 0);
  return {
    humans: Number(players[1]),
    bots: Number(players[2]),
    maxPlayers: maximum > 0 ? maximum : null,
  };
}

export function parseStatusResponse(text: string): ParsedStatus {
  const lines = rconLines(text);
  return { map: parseMap(lines), ...parsePlayerCounts(lines) };
}
