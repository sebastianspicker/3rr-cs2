/** Fetches, filters, and renders the server inventory with its latest observations. */
import { fetchJson, showToast, withLoading } from './common';
import { renderRailLoadError, renderRailLoading, renderRailServers } from './opsDeck';
import { createServerCard, createSkeletonCard } from './serverCards';
import { registerServerChoices, renderSelection } from './serverSelection';
import { isServerOnline, serverStatus, type ServerStatus } from './serverStatus';
import type { ServerListItem } from './serverTypes';

interface ActiveFleetLoad {
  promise: Promise<void>;
}

let activeLoad: ActiveFleetLoad | undefined;
let queuedRefresh: Promise<void> | undefined;
let loadGeneration = 0;
let fleetServerCount = 0;
let hasFleetResults = false;
let controlsInitialized = false;

function setFleetStat(id: string, value: string): void {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function renderFleetStats(servers: ServerListItem[]): void {
  setFleetStat('fleet-total', String(servers.length));
  setFleetStat('fleet-connected', String(servers.filter(isServerOnline).length));
  setFleetStat(
    'fleet-unobserved',
    String(servers.filter((server) => ['unknown', 'error'].includes(serverStatus(server))).length)
  );
  setFleetStat(
    'fleet-disconnected',
    String(servers.filter((server) => serverStatus(server) === 'disconnected').length)
  );
  setFleetStat('fleet-players', playerTotal(servers));
}

/** The sum is a minimum as long as any server, connected or not, is missing from it. */
function playerTotal(servers: ServerListItem[]): string {
  if (servers.some((server) => server.checking)) return '…';
  const counts = servers.flatMap(({ humans }) => (typeof humans === 'number' ? [humans] : []));
  if (!counts.length) return 'Unavailable';
  const total = counts.reduce((sum, count) => sum + count, 0);
  return counts.length < servers.length ? `at least ${total}` : String(total);
}

async function fetchServerList(endpoint: string): Promise<ServerListItem[]> {
  return (await fetchJson<{ servers: ServerListItem[] }>(endpoint)).servers;
}

function selectedStatus(): ServerStatus | 'all' {
  const value = document.getElementById('server-status-filter');
  if (!(value instanceof HTMLSelectElement)) return 'all';
  return ['connected', 'unknown', 'disconnected', 'error'].includes(value.value)
    ? (value.value as ServerStatus)
    : 'all';
}

function searchQuery(): string {
  const search = document.getElementById('server-search');
  return search instanceof HTMLInputElement ? search.value.trim().toLocaleLowerCase() : '';
}

function applyFleetFilters(): void {
  const list = document.getElementById('serverList');
  if (!list) return;
  const query = searchQuery();
  const status = selectedStatus();
  const cards = Array.from(list.querySelectorAll<HTMLElement>('.server-card:not(.skeleton-card)'));
  let visibleCount = 0;
  cards.forEach((card) => {
    const matchesQuery = !query || (card.dataset.search ?? '').includes(query);
    const matchesStatus = status === 'all' || card.dataset.status === status;
    card.hidden = !(matchesQuery && matchesStatus);
    if (!card.hidden) visibleCount += 1;
  });

  const summary = document.getElementById('fleet-filter-summary');
  if (summary) summary.textContent = `Showing ${visibleCount} of ${fleetServerCount} servers`;
  const hasFilters = Boolean(query) || status !== 'all';
  const emptyFilter = document.getElementById('fleet-empty-filter');
  if (emptyFilter) emptyFilter.hidden = !(hasFleetResults && hasFilters && visibleCount === 0);
  const clearFilters = document.getElementById('fleet-clear-filters');
  if (clearFilters) clearFilters.hidden = !hasFilters;
  renderSelection();
}

function clearFleetFilters(): void {
  const search = document.getElementById('server-search');
  if (search instanceof HTMLInputElement) search.value = '';
  const status = document.getElementById('server-status-filter');
  if (status instanceof HTMLSelectElement) status.value = 'all';
  applyFleetFilters();
  if (search instanceof HTMLInputElement) search.focus();
}

export function initServerListControls(): void {
  if (controlsInitialized) return;
  controlsInitialized = true;
  document.getElementById('server-search')?.addEventListener('input', applyFleetFilters);
  document.getElementById('server-status-filter')?.addEventListener('change', applyFleetFilters);
  document.getElementById('fleet-clear-filters')?.addEventListener('click', clearFleetFilters);
  const refresh = document.getElementById('fleet-refresh');
  if (refresh instanceof HTMLButtonElement) {
    refresh.addEventListener('click', () => {
      withLoading(refresh, () => fetchServers(true));
    });
  }
  applyFleetFilters();
}

/** The list is a table body, so messages take a row of their own. */
function showListNotice(
  list: HTMLElement,
  tone: 'secondary' | 'danger',
  ...content: Array<Node | string>
): void {
  const row = document.createElement('div');
  row.setAttribute('role', 'row');
  const notice = document.createElement('div');
  notice.className = `alert alert-${tone}`;
  notice.setAttribute('role', 'cell');
  notice.append(...content);
  row.appendChild(notice);
  list.replaceChildren(row);
}

function showEmptyFleet(list: HTMLElement): void {
  const add = document.createElement('a');
  add.href = '/add-server';
  add.textContent = 'Add a server';
  showListNotice(list, 'secondary', 'No servers configured yet. ', add, ' to begin.');
}

/** Replaces the rows; focus and open "More" menus stay with their server. */
function renderServerRows(list: HTMLElement, servers: ServerListItem[]): void {
  const focusedId = document.activeElement?.closest<HTMLElement>('#serverList .server-card')
    ?.dataset.serverId;
  const open = new Set(
    Array.from(list.querySelectorAll<HTMLElement>('.server-card:has(details[open])')).map(
      (card) => card.dataset.serverId
    )
  );
  const cards = servers.map(createServerCard);
  cards.forEach((card) => {
    const menu = card.querySelector('details');
    if (menu) menu.open = open.has(card.dataset.serverId);
  });
  list.replaceChildren(...cards);
  if (focusedId) document.getElementById(`server-choice-${focusedId}`)?.focus();
}

function renderFleet(list: HTMLElement, servers: ServerListItem[]): void {
  renderRailServers(servers);
  renderFleetStats(servers);
  fleetServerCount = servers.length;
  hasFleetResults = servers.length > 0;
  if (servers.length) renderServerRows(list, servers);
  else showEmptyFleet(list);
  registerServerChoices(servers);
  applyFleetFilters();
}

function showFleetLoadError(list: HTMLElement, refresh: boolean): void {
  renderRailLoadError(() => {
    void fetchServers(refresh);
  });
  if (hasFleetResults) {
    showToast('Server status could not be loaded. Use Refresh to try again.', 'error');
  } else {
    fleetServerCount = 0;
    registerServerChoices([]);
    renderLoadError(list);
    applyFleetFilters();
  }
}

async function loadFleet(refresh: boolean): Promise<void> {
  const list = document.getElementById('serverList');
  if (!list) return;
  const generation = ++loadGeneration;
  if (!hasFleetResults) {
    list.replaceChildren(createSkeletonCard(), createSkeletonCard());
    renderRailLoading();
  }
  list.setAttribute('aria-busy', 'true');
  let stored: ServerListItem[] | undefined;
  try {
    if (!hasFleetResults && !refresh) {
      // The stored list is quick; one silent server must not keep the page empty.
      stored = await fetchServerList('/api/servers?observe=0');
      if (generation !== loadGeneration) return;
      renderFleet(
        list,
        stored.map((server) => ({ ...server, checking: true }))
      );
      if (!stored.length) return;
    }
    const observed = await fetchServerList(refresh ? '/api/servers?refresh=1' : '/api/servers');
    if (generation !== loadGeneration) return;
    renderFleet(list, observed);
  } catch {
    if (generation !== loadGeneration) return;
    // Nobody is checking any more: the rows say "unknown" and offer Reconnect.
    if (stored) renderFleet(list, stored);
    showFleetLoadError(list, refresh);
  } finally {
    if (generation === loadGeneration) list.setAttribute('aria-busy', 'false');
  }
}

function startFleetLoad(refresh: boolean): Promise<void> {
  const promise = loadFleet(refresh);
  activeLoad = { promise };
  void promise.finally(() => {
    if (activeLoad?.promise === promise) activeLoad = undefined;
  });
  return promise;
}

export function fetchServers(refresh = false): Promise<void> {
  if (!activeLoad) return startFleetLoad(refresh);
  // An explicit refresh must not be swallowed by a non-refreshing load already in flight.
  return refresh ? refreshServersAfterMutation() : activeLoad.promise;
}

export function refreshServersAfterMutation(): Promise<void> {
  const current = activeLoad?.promise;
  if (!current) return startFleetLoad(true);
  // Run the refresh even if the in-flight load failed, so the queue always drains.
  const runQueued = (): Promise<void> => {
    queuedRefresh = undefined;
    return startFleetLoad(true);
  };
  queuedRefresh ??= current.then(runQueued, runQueued);
  return queuedRefresh;
}

function renderLoadError(list: HTMLElement): void {
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-secondary btn-sm';
  retry.textContent = 'Retry';
  retry.addEventListener('click', () => void fetchServers());
  showListNotice(list, 'danger', 'The server list could not be loaded. ', retry);
  [
    'fleet-total',
    'fleet-connected',
    'fleet-unobserved',
    'fleet-disconnected',
    'fleet-players',
  ].forEach((id) => setFleetStat(id, '–'));
}
