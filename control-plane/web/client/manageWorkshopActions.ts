/** Sends workshop mutations only after confirmation and refreshes settled state. */
import { fetchJson, runAction, showConfirm, showToast, toastError, withLoading } from './common';
import { confirmAction, el, type WorkshopFavoriteResponse } from './manageShared';
import { workshopIdFromInput } from './manageWorkshopHelpers';

export interface FavoriteActionContext {
  serverId: string;
  nameInput: HTMLInputElement | null;
  idInput: HTMLInputElement | null;
  saveButton: HTMLButtonElement | null;
  cancelButton: HTMLButtonElement | null;
  editingState: { value: number | null };
  /** Ends editing; `keepInput` leaves the fields as they are. */
  reset: (keepInput?: boolean) => void;
  reload: () => Promise<void>;
}

function inputValue(input: HTMLInputElement | null): string {
  return input ? input.value.trim() : '';
}

function favoriteRequest(
  context: FavoriteActionContext,
  editingId: number | null,
  name: string,
  workshopId: string
): Promise<WorkshopFavoriteResponse> {
  if (editingId) {
    return fetchJson<WorkshopFavoriteResponse>(
      `/api/workshop-favorites/${context.serverId}/${editingId}`,
      { method: 'PATCH', data: { name, workshop_id: workshopId } }
    );
  }
  return fetchJson<WorkshopFavoriteResponse>(`/api/workshop-favorites/${context.serverId}`, {
    method: 'POST',
    data: { name, workshop_id: workshopId },
  });
}

export async function loadWorkshopMap(
  serverId: string,
  button: HTMLButtonElement | null
): Promise<void> {
  const input = el<HTMLInputElement>('#workshopUrl');
  const raw = input?.value.trim() ?? '';
  const workshopId = workshopIdFromInput(raw);
  if (!workshopId) {
    showToast(
      raw ? 'No Workshop ID found in this URL.' : 'Paste a Workshop URL first.',
      raw ? 'error' : 'info'
    );
    input?.focus();
    return;
  }
  if (!(await confirmAction(`Load workshop map ${workshopId} on`, button))) return;
  const data = { server_id: serverId, workshop_id: workshopId };
  runAction(button, '/api/workshop-map', data, () => {
    if (input?.value.trim() === raw) input.value = '';
  });
}

export function saveWorkshopFavorite(context: FavoriteActionContext): void {
  const name = inputValue(context.nameInput);
  const workshopId = inputValue(context.idInput);
  if (!name) {
    showToast('Enter a favorite name.', 'info');
    return;
  }
  if (!/^\d{5,20}$/.test(workshopId)) {
    showToast('Workshop ID must be 5–20 digits.', 'error');
    return;
  }
  const editingId = context.editingState.value;
  withLoading(context.saveButton, () =>
    favoriteRequest(context, editingId, name, workshopId)
      .then(() => {
        showToast(editingId ? 'Favorite updated.' : 'Favorite saved.', 'success');
        // Anything typed meanwhile is a new entry and stays.
        const unchanged =
          inputValue(context.nameInput) === name && inputValue(context.idInput) === workshopId;
        if (context.editingState.value === editingId) context.reset(!unchanged);
        return context.reload();
      })
      .catch(toastError('Save favorite failed.'))
  );
}

async function launchFavorite(
  context: FavoriteActionContext,
  button: HTMLButtonElement,
  name: string,
  workshopId: string
): Promise<void> {
  if (!(await confirmAction(`Load ${name} (${workshopId}) on`, button))) return;
  runAction(button, '/api/workshop-map', {
    server_id: context.serverId,
    workshop_id: workshopId,
  });
}

function editFavorite(
  context: FavoriteActionContext,
  favoriteId: string,
  workshopId: string,
  favoriteName: string
): void {
  context.editingState.value = Number.parseInt(favoriteId, 10);
  if (context.nameInput) context.nameInput.value = favoriteName;
  if (context.idInput) context.idInput.value = workshopId;
  if (context.saveButton) context.saveButton.textContent = 'Update';
  if (context.cancelButton) context.cancelButton.hidden = false;
  context.nameInput?.focus();
}

async function deleteFavorite(
  context: FavoriteActionContext,
  button: HTMLButtonElement,
  favoriteId: string,
  name: string
): Promise<void> {
  if (!(await showConfirm(`Delete the favorite "${name}"?`, 'Delete'))) return;
  withLoading(
    button,
    () =>
      fetchJson<{ message: string }>(`/api/workshop-favorites/${context.serverId}/${favoriteId}`, {
        method: 'DELETE',
      })
        .then((data) => {
          showToast(data.message, 'success');
          // The form must not go on editing a favorite that no longer exists.
          if (String(context.editingState.value) === favoriteId) context.reset();
          return context.reload();
        })
        .catch(toastError('Delete favorite failed.')),
    'refreshWorkshopFavorites'
  );
}

export async function handleFavoriteAction(
  context: FavoriteActionContext,
  event: Event
): Promise<void> {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-favorite-action]');
  if (!button) return;
  const { favoriteId = '', workshopId = '', favoriteName = '' } = button.dataset;
  if (button.dataset.favoriteAction === 'launch') {
    await launchFavorite(context, button, favoriteName, workshopId);
    return;
  }
  if (button.dataset.favoriteAction === 'edit') {
    editFavorite(context, favoriteId, workshopId, favoriteName);
    return;
  }
  if (button.dataset.favoriteAction === 'delete')
    await deleteFavorite(context, button, favoriteId, favoriteName);
}
