/** Parses player rows conservatively from untrusted RCON text. */
import { cleanRconField, MAX_RCON_FIELD_LENGTH, rconLines } from './rconParserDisplay';

const STEAMID64_BASE = 76561197960265728n;
export const RCON_USERID_RE = /^\d{1,5}$/;

export interface ParsedPlayer {
  userid: string;
  name: string;
  steam_account_id: string | null;
  steam_id64: string | null;
}

export function steamAccountIdToSteamId64(accountId: string): string | null {
  if (!/^\d+$/.test(accountId)) return null;
  return (STEAMID64_BASE + BigInt(accountId)).toString();
}

function buildPlayer(userid: string, rawName: string, line: string): ParsedPlayer | null {
  const cleanUserid = userid.trim();
  if (!RCON_USERID_RE.test(cleanUserid)) return null;
  const name = cleanRconField(rawName.replace(/^"+|"+$/g, ''), MAX_RCON_FIELD_LENGTH);
  if (!name) return null;
  const accountId = line.match(/\[U:1:(\d+)\]/)?.[1] ?? null;
  return {
    userid: cleanUserid,
    name,
    steam_account_id: accountId,
    steam_id64: accountId ? steamAccountIdToSteamId64(accountId) : null,
  };
}

function parseTokenPlayer(line: string): ParsedPlayer | null {
  const tokens = line.replace(/^#\s*/, '').split(/\s+/);
  const userid = tokens.shift() ?? '';
  if (!RCON_USERID_RE.test(userid)) return null;
  const terminator = tokens.findIndex(
    (token) =>
      /^\[U:1:\d+\]$/.test(token) || /^STEAM_[0-5]:/i.test(token) || /^\d{1,2}:\d{2}$/.test(token)
  );
  const nameTokens = terminator < 0 ? tokens : tokens.slice(0, terminator);
  return buildPlayer(userid, nameTokens.join(' '), line);
}

function parsePlayerLine(line: string, slotFirst: boolean): ParsedPlayer | null {
  const quoted = /^#?\s{0,8}(\d{1,5})\s{1,8}"([^"]+)"/.exec(line);
  if (quoted?.[1] && quoted[2]) return buildPlayer(quoted[1], quoted[2], line);
  const slotAndId = /^(\d{1,5}):(\d{1,5}):(.+)$/.exec(line);
  if (slotAndId?.[1] && slotAndId[2] && slotAndId[3]) {
    return buildPlayer(slotFirst ? slotAndId[2] : slotAndId[1], slotAndId[3], line);
  }
  const idAndName = /^#?\s{0,8}(\d{1,5})\s{0,8}:(.+)$/.exec(line);
  if (idAndName?.[1] && idAndName[2]) {
    const rest = idAndName[2];
    const name = rest.slice(rest.indexOf(':') + 1).trim();
    if (name) return buildPlayer(idAndName[1], name, line);
  }
  return parseTokenPlayer(line);
}

function isPlayerDataLine(line: string): boolean {
  if (/^[-=]+$/.test(line)) return false;
  // The reply ends with a total such as "2 users".
  if (/^\d+ users?$/i.test(line)) return false;
  return !/^(users?|userid|name|uniqueid)\b/i.test(line) && /\d/.test(line);
}

export function parseUsersResponse(text: string): ParsedPlayer[] {
  const players = new Map<string, ParsedPlayer>();
  const lines = rconLines(text);
  // `users` announces its own field order: <slot:userid:"name">. Kick needs the user id.
  const slotFirst = lines.some((line) => /^<slot:userid:/i.test(line));
  for (const line of lines) {
    if (!isPlayerDataLine(line)) continue;
    const parsed = parsePlayerLine(line, slotFirst);
    if (parsed) players.set(parsed.userid, parsed);
  }
  return [...players.values()].sort((a, b) => Number(a.userid) - Number(b.userid));
}
