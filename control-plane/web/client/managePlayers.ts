/** Displays RCON-observed players and gates actions on verified identifiers. */
import { restoreFocus, withLoading, fetchJson, runAction } from './common';
import {
  confirmAction,
  el,
  setMessage,
  setText,
  type PlayerRow,
  type PlayersResponse,
} from './manageShared';
import { formatTime } from './time';

type PlayerAction = 'kick' | 'mute' | 'unmute';

function playerMatchesQuery(player: PlayerRow, query: string): boolean {
  return (
    !query ||
    [player.userid, player.name, player.steam_id64 ?? ''].some((value) =>
      value.toLowerCase().includes(query)
    )
  );
}

function createCell(className: string, ...content: Array<Node | string>): HTMLElement {
  const cell = document.createElement('div');
  cell.className = className;
  cell.setAttribute('role', 'cell');
  cell.append(...content);
  return cell;
}

function createPlayerAction(action: PlayerAction, player: PlayerRow): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `btn btn-sm ${action === 'kick' ? 'btn-danger' : 'btn-secondary'}`;
  button.textContent = action.charAt(0).toUpperCase() + action.slice(1);
  button.dataset.playerAction = action;
  button.dataset.userid = player.userid;
  button.dataset.name = player.name;
  button.dataset.steamid = player.steam_id64 ?? '';
  if (action !== 'kick' && !player.steam_id64) {
    button.disabled = true;
    button.title = 'The server did not report a SteamID64 for this player';
  }
  return button;
}

function createPlayerRow(player: PlayerRow): HTMLElement {
  const row = document.createElement('div');
  row.className = 'player-row';
  row.setAttribute('role', 'row');
  const id = document.createElement('span');
  id.className = 'player-id';
  id.textContent = `#${player.userid}`;
  row.append(
    createCell('player-name', id, ` ${player.name}`),
    createCell('player-meta', player.steam_id64 ?? 'Not reported'),
    createCell(
      'row-actions',
      createPlayerAction('kick', player),
      createPlayerAction('mute', player),
      createPlayerAction('unmute', player)
    )
  );
  return row;
}

function createMessageRow(message: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'player-row';
  row.setAttribute('role', 'row');
  row.append(createCell('empty-state', message));
  return row;
}

async function handlePlayerAction(
  serverId: string,
  button: HTMLButtonElement,
  reload: () => Promise<void>
): Promise<void> {
  const { playerAction, userid = '', name = '', steamid = '' } = button.dataset;
  if (playerAction === 'kick') {
    if (!(await confirmAction(`Kick ${name} (#${userid}) from`, button))) return;
    runAction(button, '/api/player-kick', { server_id: serverId, userid }, async () => {
      await reload();
      // The row is gone, and the focus with it.
      if (!button.isConnected) restoreFocus(el('#refresh_players'));
    });
    return;
  }
  if (!steamid) return;
  const endpoint = playerAction === 'mute' ? '/api/player-mute' : '/api/player-unmute';
  runAction(button, endpoint, { server_id: serverId, steamid });
}

export function initPlayerManagement(serverId: string): void {
  const list = el<HTMLDivElement>('#playersList');
  const search = el<HTMLInputElement>('#playerSearch');
  if (!list) return;
  /** The last list the server reported; null until there was one. */
  let players: PlayerRow[] | null = null;
  let loadGeneration = 0;

  function render(): void {
    if (!list) return;
    const query = search?.value.trim().toLowerCase() ?? '';
    const shown = players?.filter((player) => playerMatchesQuery(player, query)) ?? [];
    if (shown.length) {
      list.replaceChildren(...shown.map(createPlayerRow));
      return;
    }
    const message = !players
      ? 'The server did not report its players.'
      : players.length
        ? 'No players match the search.'
        : 'No players on the server.';
    list.replaceChildren(createMessageRow(message));
  }

  async function loadPlayers(refresh = false): Promise<void> {
    const generation = ++loadGeneration;
    try {
      const data = await fetchJson<PlayersResponse>(
        `/api/players/${serverId}${refresh ? '?refresh=1' : ''}`
      );
      if (generation !== loadGeneration) return;
      if (data.players) players = data.players;
      render();
      setText(
        'players-updated',
        data.players
          ? `RCON observed at ${formatTime(data.observed_at)}`
          : 'The player list is stale: the server did not answer the last query.'
      );
      setMessage('players-error', data.error ? `RCON player warning: ${data.error}` : null);
    } catch (err) {
      if (generation !== loadGeneration) return;
      render();
      setText('players-updated', `Player list stale after ${new Date().toLocaleTimeString()}`);
      setMessage('players-error', err instanceof Error ? err.message : 'Failed to load players.');
    }
  }

  search?.addEventListener('input', render);
  const refreshButton = el<HTMLButtonElement>('#refresh_players');
  refreshButton?.addEventListener('click', () => {
    withLoading(refreshButton, () => loadPlayers(true));
  });
  // Loading on each visit keeps the names behind the Kick buttons current.
  document.addEventListener('manage:tab', (event) => {
    if ((event as CustomEvent<string>).detail === 'players') void loadPlayers();
  });
  list.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-player-action]');
    if (button) void handlePlayerAction(serverId, button, () => loadPlayers(true));
  });
}
