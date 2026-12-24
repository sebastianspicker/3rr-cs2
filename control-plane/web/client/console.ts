/** Selects the appropriate page initializer after the shared browser bundle loads. */
import { initAddServerPage } from './addServer';
import { initAdminUsersPage } from './adminUsers';
import { initLoginPage } from './login';
import { initServersPage } from './servers';
import { initManagePage } from './manage';
import { initOpsDeck } from './opsDeck';
import { initSettingsPage } from './settings';

/** Pages built around one form, found by the id of that form. */
const FORM_PAGES: Array<[string, (form: HTMLFormElement) => void]> = [
  ['add-server-form', initAddServerPage],
  ['change-password-form', initSettingsPage],
  ['add-user-form', initAdminUsersPage],
];

document.addEventListener('DOMContentLoaded', () => {
  const loginForm = document.getElementById('login-form') as HTMLFormElement | null;
  if (loginForm) {
    initLoginPage(loginForm);
    return;
  }
  const currentPath = window.location.pathname;
  initOpsDeck(currentPath);
  for (const [id, init] of FORM_PAGES) {
    const form = document.getElementById(id) as HTMLFormElement | null;
    if (form) init(form);
  }
  if (currentPath === '/servers') initServersPage();
  if (currentPath.startsWith('/manage/')) {
    const serverId = document.getElementById('main')?.dataset.serverId ?? '';
    initManagePage(serverId);
  }
});
