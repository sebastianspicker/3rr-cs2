/** Bounded RCON autocomplete cache for authenticated operator input. */
import {
  isRconCommandAllowed,
  parseAutocompleteOutput,
  type RconManager,
} from '../../integrations/rcon';
import logger from '../../infrastructure/logging';

const CACHE_TTL_MS = 10 * 60 * 1000;
/** A server that is changing its map answers again soon, so do not keep a failure for long. */
const FAILURE_TTL_MS = 15 * 1000;
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 15;

export interface AutocompleteCacheEntry {
  expiresAt: number;
  suggestions: string[];
  observedAt: string;
  error: string | null;
}

export interface AutocompleteLoadResult {
  entry: AutocompleteCacheEntry;
  cached: boolean;
}

export function parseAutocompleteLimit(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

export function autocompleteQuery(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 64);
}

function collectAutocompleteResult(
  result: PromiseSettledResult<string>,
  name: string,
  serverId: string,
  outputs: string[],
  errors: string[]
): void {
  if (result.status === 'fulfilled') outputs.push(result.value);
  else {
    logger.warn({ server_id: serverId, err: result.reason }, `[rcon] ${name} failed`);
    errors.push(`${name} unavailable`);
  }
}

export function createAutocompleteLoader(rcon: RconManager) {
  const cache = new Map<string, AutocompleteCacheEntry>();
  const loading = new Map<string, Promise<AutocompleteCacheEntry>>();

  async function load(serverId: string): Promise<AutocompleteCacheEntry> {
    // Shared by everyone who waits, so it does not end when the first caller leaves.
    const options = {
      classification: 'observation' as const,
      deadlineAt: Date.now() + rcon.totalDeadlineMs,
    };
    const [commands, variables] = await Promise.allSettled([
      rcon.executeCommand(serverId, 'cmdlist', options),
      rcon.executeCommand(serverId, 'cvarlist', options),
    ]);
    const outputs: string[] = [];
    const errors: string[] = [];
    collectAutocompleteResult(commands, 'cmdlist', serverId, outputs, errors);
    collectAutocompleteResult(variables, 'cvarlist', serverId, outputs, errors);
    const failed = errors.length > 0;
    const earlier = failed ? cache.get(serverId) : undefined;
    const entry: AutocompleteCacheEntry = {
      expiresAt: Date.now() + (failed ? FAILURE_TTL_MS : CACHE_TTL_MS),
      suggestions: earlier?.suggestions.length
        ? earlier.suggestions
        : parseAutocompleteOutput(...outputs).filter(isRconCommandAllowed),
      observedAt: earlier?.observedAt || (outputs.length ? new Date().toISOString() : ''),
      error: failed ? errors.join('; ') : null,
    };
    cache.set(serverId, entry);
    return entry;
  }

  async function loadAutocomplete(
    serverId: string,
    refresh: boolean
  ): Promise<AutocompleteLoadResult> {
    const cached = cache.get(serverId);
    if (!refresh && cached && cached.expiresAt > Date.now()) return { entry: cached, cached: true };
    let pending = loading.get(serverId);
    if (!pending) {
      pending = load(serverId).finally(() => loading.delete(serverId));
      loading.set(serverId, pending);
    }
    return { entry: await pending, cached: false };
  }
  return { loadAutocomplete };
}
