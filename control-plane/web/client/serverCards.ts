/** Builds server cards without trusting incomplete status as a healthy connection. */
import { createServerTitle, createStatusIndicator, serverEndpoint } from './serverCardHeader';
import { isServerOnline, serverStatus } from './serverStatus';
import type { ServerListItem } from './serverTypes';
import { formatTime } from './time';

/** Players as `7/12`; a number the server did not report stays a dash. */
export function playerCountText(server: ServerListItem): string {
  const { humans = null, max_players: maximum = null } = server;
  if (humans !== null) return maximum === null ? String(humans) : `${humans}/${maximum}`;
  if (server.checking) return '…';
  if (server.timed_out) return 'Timed out';
  if (maximum !== null || isServerOnline(server)) return `–/${maximum ?? '–'}`;
  return serverStatus(server) === 'error' ? 'Unavailable' : 'Not observed';
}

function createServerActions(server: ServerListItem): HTMLElement {
  const actions = document.createElement('div');
  actions.className = 'server-card-actions';
  const endpoint = serverEndpoint(server);
  let reconnect: HTMLButtonElement | null = null;
  if (!isServerOnline(server) && !server.checking) {
    reconnect = document.createElement('button');
    reconnect.className = 'btn btn-sm btn-secondary reconnect-server';
    reconnect.textContent = 'Reconnect';
    reconnect.setAttribute('aria-label', `Reconnect to ${endpoint}`);
    reconnect.dataset.serverId = String(server.id);
  }
  const manage = document.createElement('a');
  manage.href = `/manage/${encodeURIComponent(String(server.id))}`;
  manage.className = 'btn btn-sm btn-primary';
  manage.textContent = 'Manage';
  manage.setAttribute('aria-label', `Manage ${endpoint}`);

  const actionMenu = document.createElement('details');
  actionMenu.className = 'server-actions-menu server-overflow';
  const actionMenuSummary = document.createElement('summary');
  actionMenuSummary.textContent = 'More';
  actionMenuSummary.setAttribute('aria-label', `More actions for ${endpoint}`);
  const remove = document.createElement('button');
  remove.className = 'btn btn-sm btn-danger delete-server';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', `Delete ${endpoint}`);
  remove.dataset.serverId = String(server.id);
  remove.dataset.serverLabel = endpoint;
  const playerSummary = document.createElement('span');
  playerSummary.className = 'server-overflow-players';
  const playerCount = document.createElement('span');
  playerCount.className = 'server-player-count';
  playerCount.textContent = playerCountText(server);
  playerSummary.append('Players ', playerCount);
  const actionMenuContent = document.createElement('div');
  actionMenuContent.className = 'server-overflow-menu';
  actionMenuContent.append(playerSummary, manage);
  if (reconnect) actionMenuContent.appendChild(reconnect);
  actionMenuContent.appendChild(remove);
  actionMenu.append(actionMenuSummary, actionMenuContent);
  actions.appendChild(actionMenu);
  return actions;
}

function formatLastCheck(server: ServerListItem): string {
  if (server.checking) return '…';
  return server.timed_out ? 'Probe timed out' : formatTime(server.observed_at, 'Unknown');
}

export function createServerCard(server: ServerListItem): HTMLElement {
  const card = document.createElement('div');
  card.className = 'server-card server-choice-row';
  card.setAttribute('role', 'row');
  card.dataset.serverId = String(server.id);
  const endpoint = serverEndpoint(server);
  const hostname = String(server.hostname).trim();
  card.dataset.status = serverStatus(server);
  card.dataset.search = `${hostname} ${endpoint}`.toLocaleLowerCase();
  const address = document.createElement('div');
  address.className = 'server-address-cell';
  address.setAttribute('role', 'cell');
  address.textContent = endpoint;
  address.classList.add('server-choice-endpoint');
  const lastCheck = document.createElement('div');
  lastCheck.className = 'server-choice-time';
  lastCheck.setAttribute('role', 'cell');
  const observed = document.createElement('span');
  observed.className = 'server-choice-time-value';
  observed.textContent = formatLastCheck(server);
  lastCheck.append(observed, createServerActions(server));
  card.append(createServerTitle(server), address, createStatusIndicator(server), lastCheck);
  return card;
}

export function createSkeletonCard(): HTMLElement {
  const card = document.createElement('div');
  card.className = 'server-card skeleton-card';
  card.setAttribute('aria-hidden', 'true');
  card.innerHTML =
    '<div class="card-header"><div class="skeleton-line skeleton-title"></div></div>' +
    '<div class="server-status-cell"><div class="skeleton-line skeleton-badge"></div></div>' +
    '<div class="skeleton-line skeleton-addr"></div><div class="skeleton-line skeleton-count"></div>' +
    '<div class="skeleton-actions">' +
    '<div class="skeleton-line skeleton-btn"></div><div class="skeleton-line skeleton-btn"></div>' +
    '</div>';
  return card;
}
