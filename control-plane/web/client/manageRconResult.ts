/** Presents RCON results without treating partial execution as unqualified success. */
import { showToast, type ApiResponse } from './common';
import { appendRconOutput } from './manageRconAppend';
import { setText } from './manageShared';

export function renderRconCommandResult(command: string, data: ApiResponse): void {
  // Commands without a reply appear too, or later output would lack its context.
  appendRconOutput(command, data.output || '(no output)');
  const type = data.history_recorded === false && data.partial ? 'info' : 'success';
  setText(
    'rcon-command-status',
    `RCON command sent at ${new Date().toLocaleTimeString()}: ${data.message}`
  );
  if (!data.output || type === 'info') showToast(data.message, type);
}
