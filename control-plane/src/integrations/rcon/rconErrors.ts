/** Typed execution failures that HTTP callers can map without parsing messages. */
import type { RconConnectFailure, RconExecutionOutcome } from './rconTypes';

export class RconExecutionError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly outcome: RconExecutionOutcome,
    options: { cause?: unknown } = {}
  ) {
    super(message, options);
    this.name = 'RconExecutionError';
  }
}

export class RconOverloadError extends RconExecutionError {
  constructor(message = 'RCON command queue is full') {
    super(message, 503, 'not_sent');
    this.name = 'RconOverloadError';
  }
}

export class RconDeadlineError extends RconExecutionError {
  constructor(outcome: RconExecutionOutcome = 'not_sent') {
    super('RCON command deadline exceeded', 504, outcome);
    this.name = 'RconDeadlineError';
  }
}

/** The command was sent, but its own time limit passed without an answer. */
export class RconTimeoutError extends RconExecutionError {
  constructor() {
    super('RCON command timed out', 502, 'unknown');
    this.name = 'RconTimeoutError';
  }
}

export class RconCancelledError extends RconExecutionError {
  constructor(outcome: RconExecutionOutcome = 'not_sent') {
    super('RCON command cancelled', 499, outcome);
    this.name = 'AbortError';
  }
}

const CONNECT_FAILURE_TEXT: Record<RconConnectFailure, string> = {
  unreachable: 'The server does not answer on its RCON port',
  unresolved: 'The host name of the server could not be resolved',
  blocked: 'The server address is a blocked local/control IP address',
  auth_rejected: 'The server rejected the stored RCON password',
};

export function connectFailureText(reason: RconConnectFailure): string {
  return CONNECT_FAILURE_TEXT[reason];
}

/** No usable connection, so the command never left the panel. */
export class RconConnectionError extends RconExecutionError {
  constructor(reason: RconConnectFailure) {
    super(connectFailureText(reason), 502, 'not_sent');
    this.name = 'RconConnectionError';
  }
}

export function executionError(error: unknown, sent: boolean): RconExecutionError {
  if (error instanceof RconExecutionError) {
    if (sent && error.outcome === 'not_sent') {
      if (error instanceof RconDeadlineError) return new RconDeadlineError('unknown');
      if (error instanceof RconCancelledError) return new RconCancelledError('unknown');
      return new RconExecutionError(error.message, error.statusCode, 'unknown', { cause: error });
    }
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new RconExecutionError(message, 502, sent ? 'unknown' : 'not_sent', { cause: error });
}
