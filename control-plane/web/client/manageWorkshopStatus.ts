/** Renders asynchronous workshop and backup status, including incomplete observations. */
import {
  showToast,
  restoreFocus,
  ApiError,
  withLoading,
  runAction,
  toastError,
  fetchJson,
  sendPostRequest,
} from './common';
import {
  buttonOf,
  confirmAction,
  el,
  on,
  setText,
  type LiveStatusResponse,
  type WorkshopFavorite,
  type WorkshopFavoritesResponse,
} from './manageShared';
import { setSessionRefresh } from './sessionFlow';
import { renderStatusStale } from './manageLiveStatusRenderers';
import { renderLiveStatus } from './manageLiveStatusView';
import { restoreRoundFromInput } from './manageWorkshopHelpers';
import {
  handleFavoriteAction,
  loadWorkshopMap,
  saveWorkshopFavorite,
  type FavoriteActionContext,
} from './manageWorkshopActions';
import { formatTime } from './time';

export function initBackups(serverId: string): void {
  on('#list_backups', 'click', (event) => {
    withLoading(buttonOf(event), () =>
      sendPostRequest('/api/list-backups', { server_id: serverId })
        .then((d) => {
          const box = el<HTMLElement>('#backup-list-result');
          if (!box) {
            showToast(d.message, 'info');
            return;
          }
          box.hidden = false;
          setText(
            'backup-list-state',
            d.backup_state === 'listed'
              ? 'Backups found'
              : d.backup_state === 'none'
                ? 'No backups reported by server'
                : 'Backup state unknown'
          );
          setText('backup-list-output', d.raw_output ?? d.message);
        })
        .catch(toastError('List backups failed.'))
    );
  });
  on('#restore_latest_backup', 'click', (event) => {
    const button = buttonOf(event);
    void confirmAction('Restore the latest round backup on', button).then((confirmed) => {
      if (confirmed) runAction(button, '/api/restore-latest-backup', { server_id: serverId });
    });
  });

  const openButton = el<HTMLButtonElement>('#restore_backup');
  const row = el<HTMLElement>('#restore_backup_row');
  const input = el<HTMLInputElement>('#restore_round_input');
  const submit = el<HTMLButtonElement>('#restore_round_submit');
  function showRestoreRow(visible: boolean): void {
    if (row) row.hidden = !visible;
    openButton?.setAttribute('aria-expanded', String(visible));
    if (visible && input) input.value = '';
    if (visible) input?.focus();
    else restoreFocus(openButton, row);
  }
  openButton?.addEventListener('click', () => showRestoreRow(Boolean(row?.hidden)));
  on('#restore_round_cancel', 'click', () => showRestoreRow(false));
  input?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submit?.click();
  });
  submit?.addEventListener('click', () => {
    const round = restoreRoundFromInput(input?.value ?? '');
    if (round === null) {
      showToast('Enter a round number from 1 to 99.', 'info');
      input?.focus();
      return;
    }
    void confirmAction(`Restore round ${round} on`, submit).then((confirmed) => {
      if (!confirmed) return;
      runAction(submit, '/api/restore-round', { server_id: serverId, round_number: round }, () =>
        showRestoreRow(false)
      );
    });
  });
}

export function initWorkshopMap(serverId: string): void {
  const favoritesList = el<HTMLDivElement>('#workshopFavoritesList');
  const favoriteNameInput = el<HTMLInputElement>('#favoriteWorkshopName');
  const favoriteIdInput = el<HTMLInputElement>('#favoriteWorkshopId');
  const favoriteSaveButton = el<HTMLButtonElement>('#addWorkshopFavorite');
  const favoriteCancelButton = el<HTMLButtonElement>('#cancelWorkshopFavorite');
  const editingState: { value: number | null } = { value: null };

  function resetFavoriteForm(keepInput = false): void {
    editingState.value = null;
    if (favoriteNameInput && !keepInput) favoriteNameInput.value = '';
    if (favoriteIdInput && !keepInput) favoriteIdInput.value = '';
    if (favoriteSaveButton) favoriteSaveButton.textContent = 'Save';
    if (favoriteCancelButton) favoriteCancelButton.hidden = true;
  }

  /** `null`: the list could not be loaded, which is not the same as an empty one. */
  function renderFavorites(favorites: WorkshopFavorite[] | null): void {
    if (!favoritesList) return;
    favoritesList.replaceChildren();
    if (!favorites?.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = favorites
        ? 'No saved workshop favorites for this server.'
        : 'Favorites could not be loaded.';
      favoritesList.appendChild(empty);
      return;
    }

    favorites.forEach((favorite) => {
      const row = document.createElement('div');
      row.className = 'compact-row';
      const main = document.createElement('div');
      main.className = 'compact-row-main';
      const title = document.createElement('div');
      title.className = 'compact-row-title';
      title.textContent = favorite.name;
      const meta = document.createElement('div');
      meta.className = 'compact-row-meta';
      meta.textContent = `Workshop ${favorite.workshop_id} · updated ${formatTime(favorite.updated_at)}`;
      main.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'row-actions';
      const favoriteActions = [
        ['launch', 'Load', 'btn-secondary'],
        ['edit', 'Edit', 'btn-secondary'],
        ['delete', 'Delete', 'btn-danger'],
      ] as const;
      favoriteActions.forEach(([action, label, klass]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `btn ${klass} btn-sm`;
        button.textContent = label;
        button.dataset.favoriteAction = action;
        button.dataset.favoriteId = String(favorite.id);
        button.dataset.workshopId = favorite.workshop_id;
        button.dataset.favoriteName = favorite.name;
        actions.appendChild(button);
      });

      row.append(main, actions);
      favoritesList.appendChild(row);
    });
  }

  async function loadFavorites(): Promise<void> {
    try {
      const data = await fetchJson<WorkshopFavoritesResponse>(
        `/api/workshop-favorites/${serverId}`
      );
      renderFavorites(data.favorites);
    } catch (err) {
      renderFavorites(null);
      showToast(err instanceof Error ? err.message : 'Failed to load favorites.', 'error');
    }
  }

  const actionContext: FavoriteActionContext = {
    serverId,
    nameInput: favoriteNameInput,
    idInput: favoriteIdInput,
    saveButton: favoriteSaveButton,
    cancelButton: favoriteCancelButton,
    editingState,
    reset: resetFavoriteForm,
    reload: loadFavorites,
  };

  on('#loadWorkshopMap', 'click', (event) => {
    void loadWorkshopMap(serverId, buttonOf(event));
  });

  on('#addWorkshopFavorite', 'click', () => {
    saveWorkshopFavorite(actionContext);
  });

  favoriteCancelButton?.addEventListener('click', () => {
    resetFavoriteForm();
    favoriteNameInput?.focus();
  });

  on('#refreshWorkshopFavorites', 'click', (event) => {
    withLoading(buttonOf(event), loadFavorites);
  });

  favoritesList?.addEventListener('click', (event) => {
    void handleFavoriteAction(actionContext, event);
  });

  const COLLECTION_ID_RE = /^\d{5,20}$/;

  on('#loadWorkshopCollection', 'click', (event) => {
    const button = buttonOf(event);
    const collInput = el<HTMLInputElement>('#workshopCollectionId');
    const raw = collInput?.value.trim() ?? '';
    if (!raw) {
      showToast('Paste a Workshop Collection ID first.', 'info');
      return;
    }
    if (!COLLECTION_ID_RE.test(raw)) {
      showToast('Collection ID must be 5–20 digits.', 'error');
      return;
    }
    void confirmAction(`Load workshop collection ${raw} on`, button).then((confirmed) => {
      if (!confirmed) return;
      const data = { server_id: serverId, collection_id: raw };
      runAction(button, '/api/workshop-collection', data, () => {
        if (collInput?.value.trim() === raw) collInput.value = '';
      });
    });
  });

  void loadFavorites();
}

/** What one status request brought; empty when a newer request replaced it. */
interface StatusRead {
  data?: LiveStatusResponse;
  error?: Error;
}

/** Polls the server status; returns a refresh that reports its failure to the operator. */
export function initLiveStatus(serverId: string): () => Promise<void> {
  let liveStatusInterval: ReturnType<typeof setInterval> | undefined;
  let liveStatusGeneration = 0;
  let serverGone = false;
  let inFlight: Promise<StatusRead> | undefined;
  let inFlightIsRefresh = false;
  let resumePending = false;

  function fetchLiveStatus(refresh = false): Promise<StatusRead> {
    if (document.hidden || serverGone) return Promise.resolve({});
    if (!inFlight) return startLiveStatusLoad(refresh);
    // A poll may answer from the server's cache; an explicit refresh must reach the server.
    if (refresh && !inFlightIsRefresh) return inFlight.then(() => fetchLiveStatus(true));
    return inFlight;
  }

  function startLiveStatusLoad(refresh: boolean): Promise<StatusRead> {
    const promise = loadLiveStatus(refresh);
    inFlight = promise;
    inFlightIsRefresh = refresh;
    void promise.finally(() => {
      if (inFlight === promise) inFlight = undefined;
      if (resumePending && !document.hidden) {
        resumePending = false;
        void fetchLiveStatus();
      }
    });
    return promise;
  }

  async function loadLiveStatus(refresh: boolean): Promise<StatusRead> {
    const generation = ++liveStatusGeneration;
    try {
      const data = await fetchJson<LiveStatusResponse>(
        `/api/status/${serverId}${refresh ? '?refresh=1' : ''}`
      );
      if (generation !== liveStatusGeneration) return {};
      renderLiveStatus(data);
      return { data };
    } catch (err) {
      if (generation !== liveStatusGeneration) return {};
      const error = err instanceof Error ? err : new Error('Failed to refresh status.');
      // Deleted, or access taken away: asking again cannot help.
      serverGone = err instanceof ApiError && [403, 404].includes(err.status);
      renderStatusStale(error.message, serverGone);
      return { error };
    }
  }

  async function refreshStatus(): Promise<void> {
    const { error } = await fetchLiveStatus(true);
    if (error) showToast(error.message, 'error');
  }

  setSessionRefresh(async () => {
    // A tab hide discards the read in flight; read once more if the tab is visible again.
    for (let attempt = 0; attempt < 2; attempt++) {
      // A pre-mutation observation must finish before the explicit post-setup read.
      while (inFlight) await inFlight;
      const { data, error } = await fetchLiveStatus(true);
      if (error) throw error;
      if (data || document.hidden) return data;
    }
    return undefined;
  });
  void fetchLiveStatus();
  const refreshButton = el<HTMLButtonElement>('#refresh_status');
  refreshButton?.addEventListener('click', () => {
    withLoading(refreshButton, refreshStatus);
  });
  // A page opened in a background tab starts polling, with a first fetch, once it is shown.
  if (!document.hidden) {
    liveStatusInterval = setInterval(() => {
      void fetchLiveStatus();
    }, 30000);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resumePending = false;
      ++liveStatusGeneration;
      clearInterval(liveStatusInterval);
      liveStatusInterval = undefined;
    } else if (!liveStatusInterval) {
      if (inFlight) resumePending = true;
      else {
        resumePending = false;
        void fetchLiveStatus();
      }
      liveStatusInterval = setInterval(() => {
        void fetchLiveStatus();
      }, 30000);
    }
  });
  return refreshStatus;
}
