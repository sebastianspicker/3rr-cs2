/** Reads the optional visible-player cap without treating malformed output as data. */
export function parseVisibleMaxPlayers(text: string): number | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const value = Number.parseInt(
    /sv_visiblemaxplayers"?\s{0,8}[=:]?\s{0,8}"?(-?\d{1,5})/i.exec(text)?.[1] ?? '',
    10
  );
  return value > 0 ? value : null;
}
