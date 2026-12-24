/** Renders individual status fields without assuming a complete RCON response. */
import { type LiveStatusResponse } from './manageShared';
import { formatTime } from './time';

export function displayLiveText(value: string | null): string {
  // An empty reply (e.g. hostname '') is shown like a missing one.
  return value || '–';
}

export function displayLiveNumber(value: number | null): string {
  return value === null ? '–' : String(value);
}

export function displayLivePlayers(data: LiveStatusResponse): string {
  const state = Number(data.humans !== null) * 2 + Number(data.max_players !== null);
  switch (state) {
    case 1:
      return `–/${data.max_players}`;
    case 2:
      return String(data.humans);
    case 3:
      return `${data.humans}/${data.max_players}`;
    default:
      return '–';
  }
}

export interface LiveStatusIndicator {
  badgeClass: 'badge-connected' | 'badge-disconnected' | 'badge-unknown';
  label: string;
}

/** Keeps every observed-status indicator on the manage page semantically aligned. */
export function liveStatusIndicator(data: LiveStatusResponse): LiveStatusIndicator {
  if (data.partial) {
    return { badgeClass: 'badge-unknown', label: 'Partly observed' };
  }
  if (data.error) {
    return { badgeClass: 'badge-unknown', label: 'Status unavailable' };
  }
  if ([data.connected, data.authenticated, data.complete].every(Boolean)) {
    return { badgeClass: 'badge-connected', label: 'Connected' };
  }
  return { badgeClass: 'badge-disconnected', label: 'Disconnected' };
}

export function displayLiveObserved(data: LiveStatusResponse): string {
  if (data.observed_at) return `RCON observed at ${formatTime(data.observed_at)}`;
  return `RCON observation unavailable at ${new Date().toLocaleTimeString()}`;
}

export function displayLiveError(error: string | null): string | null {
  return error ? `RCON warning: ${error}` : null;
}
