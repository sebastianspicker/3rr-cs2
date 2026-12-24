/** Renders independent live-status regions from the shared display model. */
import { el, setHidden, setMessage, setText, type LiveStatusResponse } from './manageShared';
import type { LiveStatusView } from './manageLiveStatusFormat';
import { formatTime } from './time';

export function renderStatusMetrics(view: LiveStatusView): void {
  setText('live-hostname', view.hostname);
  setText('live-map', view.map);
  setText('live-players', view.players);
  setText('manage-tab-player-count', view.players);
  setText('live-bots', view.bots);
  setText('live-max-players', view.maximum);
}

export function renderStatusFeedback(view: LiveStatusView): void {
  setText('live-status-state', view.state);
  setText('live-status-updated', view.updated);
  setMessage('live-status-error', view.error);
}

export function renderTruthRail(data: LiveStatusResponse, view: LiveStatusView): void {
  const observedAt = data.observed_at ? formatTime(data.observed_at) : 'Unavailable';
  setText('truth-observed-time', observedAt);
  setText(
    'truth-observed-detail',
    view.error
      ? `${view.state} · ${view.error}`
      : `${view.map} · ${view.players} players · ${view.bots} bots`
  );
  setText('truth-rail-map', view.map);
  setText(
    'truth-rail-players',
    `${data.humans ?? 'Unknown'} humans · ${data.bots ?? 'unknown'} bots`
  );
  setText('truth-rail-observed-at', data.observed_at ? observedAt : 'No observation yet');
}

function showBadge(badgeClass: string, label: string): void {
  const badge = el<HTMLElement>('#manage-status-badge');
  if (!badge) return;
  badge.className = `badge ${badgeClass}`;
  if (badge.textContent?.trim() === label) return;
  badge.textContent = label;
  // Announced on a change only, not on every poll.
  setText('live-status-announcement', `Server status: ${label}`);
}

function showAlert(message: string | null, serverGone = false): void {
  setText('manage-alert-text', message ?? '');
  setHidden('manage-alert-link', !serverGone);
  setHidden('manage-alert', !message);
}

export function renderStatusIndicators(data: LiveStatusResponse, view: LiveStatusView): void {
  showBadge(view.indicator.badgeClass, view.indicator.label);
  showAlert(
    data.connected && data.authenticated
      ? null
      : 'RCON is not connected, so commands will fail. Use Reconnect to try again.'
  );
}

/** The last request failed: values stay on the page, marked as old. */
export function renderStatusStale(message: string, serverGone: boolean): void {
  showBadge('badge-unknown', 'Status stale');
  setText('session-observation-label', 'Last observed');
  setText('truth-observed-detail', `Status stale · ${message}`);
  setText('live-status-state', 'Status stale');
  setText('live-status-updated', `RCON refresh failed at ${new Date().toLocaleTimeString()}`);
  setMessage('live-status-error', message);
  if (serverGone) showAlert('This server is no longer available to you.', true);
}

export function renderPageTitle(view: LiveStatusView): void {
  if (!view.pageTitle) return;
  const title = el<HTMLElement>('#manage-title');
  if (title) title.textContent = view.pageTitle;
  const activeRailName = el<HTMLElement>('#nav-server-list a[aria-current] strong');
  if (activeRailName) activeRailName.textContent = view.pageTitle;
  document.title = `3RR - ${view.pageTitle}`;
}
