/** Applies shared safety limits to RCON text before it is parsed or displayed. */
import { cleanRconDisplayText } from '../../shared/rconDisplay';

export const MAX_RCON_FIELD_LENGTH = 128;
const MAX_LINE_LENGTH = 512;

export function cleanRconField(value: string, maxLength = MAX_RCON_FIELD_LENGTH): string {
  return cleanRconDisplayText(value, { trim: true, maxLength });
}

/** Trimmed, non-empty lines. Longer lines are no console output worth parsing. */
export function rconLines(text: string): string[] {
  if (typeof text !== 'string') return [];
  return text
    .split('\n')
    .filter((line) => line.length <= MAX_LINE_LENGTH)
    .map((line) => line.trim())
    .filter(Boolean);
}
