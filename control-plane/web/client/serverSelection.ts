/** Keeps the chosen server, its last observation and the main button in step. */
import { showToast } from './common';
import { serverDisplayName, serverEndpoint } from './serverCardHeader';
import type { ServerListItem } from './serverTypes';
import { formatTime } from './time';

let initialized = false;
let firstChoiceMade = false;
let selected: ServerListItem | null = null;
const serversById = new Map<string, ServerListItem>();

function setText(id: string, value: string): void {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function displayCount(value: number | null | undefined, noun: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return `Unknown ${noun}s`;
  return `${String(value)} ${noun}${value === 1 ? '' : 's'}`;
}

function serverRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('#serverList .server-choice-row'));
}

/** Shows the choice only while its row is visible, so the main button never surprises. */
export function renderSelection(): void {
  const server = selected;
  const id = String(server?.id);
  const rows = serverRows();
  const hidden = !server || rows.some((row) => row.dataset.serverId === id && row.hidden);
  ['selected-server', 'selected-server-warning', 'selected-server-actions'].forEach((region) => {
    document.getElementById(region)?.toggleAttribute('hidden', hidden);
  });
  rows.forEach((row) => {
    const isSelected = row.dataset.serverId === id;
    row.classList.toggle('is-selected', isSelected);
    const radio = row.querySelector<HTMLInputElement>('.server-choice-input');
    if (radio) radio.checked = isSelected;
  });
  if (!server) return;

  const name = serverDisplayName(server);
  setText('selected-server-name', name);
  setText('selected-server-endpoint', serverEndpoint(server));
  setText('selected-server-observed', formatTime(server.observed_at, 'Unknown'));
  setText('selected-server-map', server.map ?? 'Unknown');
  setText(
    'selected-server-players',
    `${displayCount(server.humans, 'human')} · ${displayCount(server.bots, 'bot')}`
  );
  const prepare = document.getElementById('prepare-selected-server');
  if (prepare instanceof HTMLAnchorElement) {
    prepare.href = `/manage/${encodeURIComponent(id)}`;
    prepare.textContent = `Prepare ${name}`;
  }
}

function selectServer(serverId: string): void {
  selected = serversById.get(serverId) ?? selected;
  renderSelection();
}

export function registerServerChoices(servers: ServerListItem[]): void {
  const previous = selected;
  serversById.clear();
  servers.forEach((server) => serversById.set(String(server.id), server));
  selected = serversById.get(String(previous?.id)) ?? null;
  if (previous && !selected) {
    showToast(`${serverDisplayName(previous)} is no longer in your list. Choose a server.`, 'info');
  } else if (!firstChoiceMade) {
    selected = servers[0] ?? null;
    firstChoiceMade = selected !== null;
  }
  renderSelection();
}

export function initServerSelection(): void {
  if (initialized) return;
  initialized = true;
  const list = document.getElementById('serverList');
  list?.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.matches('.server-choice-input')) return;
    selectServer(target.value);
  });
  list?.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('a, button, details, input, label, summary')) return;
    const row = target.closest<HTMLElement>('.server-choice-row');
    if (row?.dataset.serverId) selectServer(row.dataset.serverId);
  });
}
