/** Validated deployment settings for manager admission and execution budgets. */
import type { RconManagerOptions } from '../integrations/rcon';
import { positiveIntegerSetting } from './settings';

const SETTINGS = {
  RCON_COMMAND_TIMEOUT_MS: 'commandTimeoutMs',
  RCON_TOTAL_DEADLINE_MS: 'totalDeadlineMs',
  RCON_MAX_QUEUED_PER_SERVER: 'maxQueuedPerServer',
  RCON_MAX_QUEUED_GLOBAL: 'maxQueuedGlobal',
  RCON_STARTUP_CONCURRENCY: 'startupConcurrency',
} as const;

export function rconOptionsFromEnvironment(env = process.env): RconManagerOptions {
  const options: RconManagerOptions = {};
  for (const [name, key] of Object.entries(SETTINGS)) {
    const value = positiveIntegerSetting(name, undefined, env);
    if (value !== undefined) options[key] = value;
  }
  return options;
}
