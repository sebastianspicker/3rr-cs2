/** User list, creation, access, password, role and deletion for administrators. */
import {
  failureText,
  fetchJson,
  sendPostRequest,
  restoreFocus,
  setStatus,
  showConfirm,
  withLoading,
  ApiError,
} from './common';
import { inputValue, onSubmit } from './pageForms';

interface UserServer {
  id: number;
  serverIP: string;
  serverPort: number;
  exclusive: boolean;
}

interface PanelUser {
  id: number;
  username: string;
  is_admin: number;
  servers: UserServer[];
}

const UNCONFIRMED = 'The result could not be confirmed. Refresh the list to check.';
const byId = (id: string) => document.getElementById(id);
const endpoint = (server: UserServer) => `${server.serverIP}:${server.serverPort}`;
const listStatus = () => byId('user-list-status');
const editStatus = () => byId('edit-user-status');

let users: PanelUser[] = [];
let editedUserId: number | null = null;
let loadGeneration = 0;

const editedUser = () => users.find((user) => user.id === editedUserId);

function cell(text: string): HTMLTableCellElement {
  const element = document.createElement('td');
  element.textContent = text;
  return element;
}

function createUserRow(user: PanelUser, currentUserId: number): HTMLTableRowElement {
  const row = document.createElement('tr');
  const action = document.createElement('td');
  if (user.id === currentUserId) {
    action.className = 'text-muted small';
    action.textContent = '(you)';
  } else {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn btn-secondary btn-sm';
    edit.dataset.editUser = String(user.id);
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', `Edit ${user.username}`);
    edit.addEventListener('click', () => openEditor(user.id));
    action.append(edit);
  }
  row.append(
    cell(String(user.id)),
    cell(user.username),
    cell(user.is_admin ? 'Admin' : 'Operator'),
    cell(String(user.servers.length)),
    action
  );
  return row;
}

function renderEditor(): void {
  const user = editedUser();
  const editor = byId('edit-user');
  if (!editor) return;
  editor.hidden = !user;
  if (!user) return;
  const heading = byId('edit-user-heading');
  if (heading) heading.textContent = `Edit ${user.username}`;
  const own = new Set<string>();
  editor.querySelectorAll<HTMLInputElement>('[data-server-id]').forEach((box) => {
    const id = box.dataset.serverId ?? '';
    own.add(id);
    box.checked = user.servers.some((server) => String(server.id) === id);
  });
  const others = user.servers.filter((server) => !own.has(String(server.id)));
  const note = byId('edit-user-other-servers');
  if (note) {
    note.hidden = others.length === 0;
    note.textContent = `Also has access to servers that you cannot use: ${others.map(endpoint).join(', ')}.`;
  }
  const role = byId('edit-user-role');
  if (role) role.textContent = user.is_admin ? 'Make operator' : 'Make administrator';
}

function openEditor(userId: number): void {
  editedUserId = userId;
  const status = editStatus();
  if (status) status.hidden = true;
  (byId('reset-password-form') as HTMLFormElement | null)?.reset();
  renderEditor();
  byId('edit-user-heading')?.focus();
}

function closeEditor(): void {
  const button = document.querySelector<HTMLElement>(`[data-edit-user="${editedUserId}"]`);
  editedUserId = null;
  renderEditor();
  (button ?? byId('refresh-users'))?.focus();
}

async function loadUsers(currentUserId: number): Promise<void> {
  const generation = ++loadGeneration;
  const table = byId('user-table');
  table?.setAttribute('aria-busy', 'true');
  try {
    const result = await fetchJson<{ users: PanelUser[] }>('/api/users/list');
    if (generation !== loadGeneration) return;
    users = result.users;
    byId('user-table-body')?.replaceChildren(
      ...users.map((user) => createUserRow(user, currentUserId))
    );
    const status = listStatus();
    if (status) status.hidden = true;
    renderEditor();
  } catch {
    if (generation !== loadGeneration) return;
    setStatus(listStatus(), 'Users could not be loaded. Use Refresh to try again.', 'danger');
  } finally {
    if (generation === loadGeneration) table?.setAttribute('aria-busy', 'false');
  }
}

function deletionQuestion(user: PanelUser): string {
  const lost = user.servers.filter((server) => server.exclusive).map(endpoint);
  const servers = lost.length
    ? ` No other user has access to ${lost.join(', ')}, so ${lost.length === 1 ? 'this server is' : 'these servers are'} deleted from the panel too.`
    : '';
  return `Delete user "${user.username}"?${servers} This cannot be undone.`;
}

function deletionResult(serverIds: unknown): string {
  const count = Array.isArray(serverIds) ? serverIds.length : 0;
  if (count === 0) return 'User deleted.';
  return `User deleted, together with ${count} ${count === 1 ? 'server' : 'servers'}.`;
}

/** Shows a result beside the controls, or above the list if another user is edited by now. */
function report(user: PanelUser, text: string, tone: 'success' | 'danger'): void {
  if (editedUserId === user.id) setStatus(editStatus(), text, tone);
  else setStatus(listStatus(), `${user.username}: ${text}`, tone);
}

async function deleteUser(user: PanelUser, reload: () => Promise<void>): Promise<void> {
  const closeIfOpen = () => {
    if (editedUserId === user.id) closeEditor();
  };
  if (!(await showConfirm(deletionQuestion(user), 'Delete user'))) return;
  try {
    const result = await fetchJson<{ deleted_server_ids?: number[] }>('/api/users/delete', {
      method: 'POST',
      data: { userId: user.id },
    });
    // Loading replaces the rows and hides the status: move focus and report afterwards.
    await reload();
    closeIfOpen();
    setStatus(listStatus(), deletionResult(result.deleted_server_ids), 'success');
  } catch (error) {
    const text = failureText(error, UNCONFIRMED);
    if (error instanceof ApiError && error.details.user_deleted === true) {
      await reload();
      closeIfOpen();
      setStatus(listStatus(), text, 'danger');
    } else {
      report(user, text, 'danger');
    }
  }
}

/** Sends one change for a user and shows the result. */
async function change(
  user: PanelUser,
  route: string,
  data: Record<string, unknown>,
  reload: () => Promise<void>
): Promise<boolean> {
  try {
    const { message } = await sendPostRequest(route, { userId: user.id, ...data });
    await reload();
    report(user, `${message}.`.replace(/\.\.$/, '.'), 'success');
    return true;
  } catch (error) {
    report(user, failureText(error, UNCONFIRMED), 'danger');
    return false;
  }
}

function initEditor(reload: () => Promise<void>): void {
  byId('edit-user-close')?.addEventListener('click', closeEditor);
  byId('edit-user')
    ?.querySelectorAll<HTMLInputElement>('[data-server-id]')
    .forEach((box) => {
      box.addEventListener('change', () => {
        const user = editedUser();
        if (!user) return;
        const data = { serverId: Number(box.dataset.serverId), granted: box.checked };
        box.disabled = true;
        void change(user, '/api/users/access', data, reload).then((changed) => {
          // A refused change goes back to what is stored, for whichever user is edited by now.
          // After a saved one the reload has done that; if it failed, the box is still right.
          if (!changed) renderEditor();
          box.disabled = false;
          restoreFocus(box);
        });
      });
    });
  onSubmit(byId('reset-password-form') as HTMLFormElement | null, 'Setting…', async (form) => {
    const user = editedUser();
    if (!user) return;
    const data = { newPassword: inputValue('reset-password') };
    const changed = await change(user, '/api/users/reset-password', data, reload);
    if (changed && editedUserId === user.id) form.reset();
  });
  const role = byId('edit-user-role') as HTMLButtonElement | null;
  role?.addEventListener('click', () => {
    withLoading(role, async () => {
      const user = editedUser();
      if (!user) return;
      const isAdmin = !user.is_admin;
      const question = isAdmin
        ? `Make "${user.username}" an administrator? Administrators manage all users.`
        : `Remove administrator rights from "${user.username}"?`;
      if (await showConfirm(question, isAdmin ? 'Make administrator' : 'Make operator')) {
        await change(user, '/api/users/role', { isAdmin }, reload);
      }
    });
  });
  const remove = byId('edit-user-delete') as HTMLButtonElement | null;
  remove?.addEventListener('click', () => {
    withLoading(remove, async () => {
      const user = editedUser();
      if (user) await deleteUser(user, reload);
    });
  });
}

export function initAdminUsersPage(addForm: HTMLFormElement): void {
  const currentUserId = Number(byId('main')?.dataset.userId);
  const reload = () => loadUsers(currentUserId);
  const refresh = byId('refresh-users') as HTMLButtonElement | null;
  refresh?.addEventListener('click', () => withLoading(refresh, reload));
  initEditor(reload);
  onSubmit(addForm, 'Adding…', async () => {
    const status = byId('add-user-status');
    const serverId = inputValue('new-user-server');
    try {
      await sendPostRequest('/api/users/add', {
        username: inputValue('new-username'),
        password: inputValue('new-user-password'),
        ...(serverId ? { serverId: Number(serverId) } : {}),
      });
      addForm.reset();
      await reload();
      setStatus(status, 'User created.', 'success');
    } catch (error) {
      setStatus(status, failureText(error, UNCONFIRMED), 'danger');
    }
  });
  void reload();
}
