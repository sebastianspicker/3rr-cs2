import { currentExecutionOptions } from '../../../shared/executionContext';
/** RCON command validation and partial-success handling for operator requests. */
import type { RconHistoryRepository } from '../../../infrastructure/sqlite';
import {
  isRconCommandAllowed,
  RconExecutionError,
  type RconManager,
} from '../../../integrations/rcon';
import logger from '../../../infrastructure/logging';

export function validatedRconCommand(value: unknown): string | null {
  if (!isRconCommandAllowed(value) || typeof value !== 'string') return null;
  return value.trim();
}

export function createRecordedCommandExecutor(
  rcon: RconManager,
  { recordRconCommand }: RconHistoryRepository
) {
  function recordSentCommand(userId: number, serverId: string, command: string): boolean {
    try {
      recordRconCommand(userId, serverId, command);
      return true;
    } catch (err) {
      logger.warn({ err, server_id: serverId }, '[rcon] command sent but not added to history');
      return false;
    }
  }

  async function executeRecordedCommand(
    serverId: string,
    userId: number,
    command: string
  ): Promise<Record<string, unknown>> {
    let output: string;
    try {
      output = await rcon.executeCommand(serverId, command, currentExecutionOptions());
    } catch (error) {
      // Sent without an answer, as with a map change: it still belongs in the history.
      if (error instanceof RconExecutionError && error.outcome === 'unknown') {
        recordSentCommand(userId, serverId, command);
      }
      throw error;
    }
    const recorded = recordSentCommand(userId, serverId, command);
    return {
      message: recorded ? 'Command sent.' : 'Command sent, but history was not recorded.',
      output: output || undefined,
      command_sent: true,
      history_recorded: recorded,
      partial: !recorded,
    };
  }
  return { executeRecordedCommand };
}
