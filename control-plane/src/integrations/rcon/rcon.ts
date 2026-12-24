/** Explicit RCON construction boundary. */
import { RconConnectionLifecycle } from './rconLifecycle';
import type { RconManagerOptions, RconServerStore } from './rconTypes';

/** Public API marker retained for routes, tests, and application lifecycle code. */
export class RconManager extends RconConnectionLifecycle {}

export function createRconManager(
  store: RconServerStore,
  options: RconManagerOptions = {}
): RconManager {
  return new RconManager(store, options);
}
