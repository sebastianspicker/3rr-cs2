/** Handles reconnect and removal actions delegated from the server list. */
import {
  ApiError,
  sendPostRequest,
  showConfirm,
  showToast,
  toastError,
  withLoading,
} from './common';
import { refreshServersAfterMutation } from './serverListLoader';

function buttonOf(node: HTMLElement): HTMLButtonElement | null {
  return node instanceof HTMLButtonElement ? node : null;
}

export async function handleServerAction(event: Event): Promise<void> {
  const target = event.target as HTMLElement;
  const reconnect = target.closest<HTMLElement>('.reconnect-server');
  const remove = target.closest<HTMLElement>('.delete-server');
  if (reconnect?.dataset.serverId) {
    const serverId = reconnect.dataset.serverId;
    withLoading(
      buttonOf(reconnect),
      () =>
        sendPostRequest('/api/reconnect-server', { server_id: serverId })
          .then(() => {
            showToast('Reconnected successfully.', 'success');
            return refreshServersAfterMutation();
          })
          .catch(toastError('Reconnect failed.')),
      'fleet-refresh'
    );
    return;
  }
  if (!remove?.dataset.serverId) return;
  const confirmed = await showConfirm(
    `Remove ${remove.dataset.serverLabel ?? 'this server'} from your server list? Your Workshop favorites and sent commands for it are deleted. If no other operator has access, the saved endpoint is deleted too.`,
    'Remove server'
  );
  if (!confirmed) return;
  const serverId = remove.dataset.serverId;
  withLoading(
    buttonOf(remove),
    () =>
      sendPostRequest('/api/delete-server', { server_id: serverId })
        .then((reply) => {
          showToast(`${reply.message}.`, 'success');
          return refreshServersAfterMutation();
        })
        .catch((error: unknown) => {
          // The row can be gone even when RCON cleanup failed; show the list as it is now.
          // 404: another tab or operator removed it already.
          if (
            error instanceof ApiError &&
            (error.details.server_deleted === true || error.status === 404)
          ) {
            void refreshServersAfterMutation();
          }
          toastError('Delete failed.')(error);
        }),
    'fleet-refresh'
  );
}
