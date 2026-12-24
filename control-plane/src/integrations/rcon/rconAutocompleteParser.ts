/** Extracts operator-safe command suggestions from noisy RCON console output. */
function isAutocompleteDataLine(line: string): boolean {
  if (!line || /^[-=]+$/.test(line) || /^(cmdlist|cvarlist)$/i.test(line)) return false;
  // Summary lines only; descriptions may contain the same words.
  return !/^(total\b|\d+\s+(total\s+)?(convars?|cvars?|commands?)\b|\])/i.test(line);
}

export function parseAutocompleteOutput(...outputs: string[]): string[] {
  const suggestions = new Set<string>();
  for (const output of outputs) {
    if (typeof output !== 'string') continue;
    for (const rawLine of output.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!isAutocompleteDataLine(line)) continue;
      const suggestion = line.match(/^"?([A-Za-z0-9_:+.-]{2,64})"?\b/)?.[1];
      if (suggestion) suggestions.add(suggestion);
    }
  }
  return [...suggestions].sort((a, b) => a.localeCompare(b));
}
