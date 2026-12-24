/** Password change and browser appearance on the settings page. */
import { ApiError, failureText, sendPostRequest, setStatus } from './common';
import { inputValue, onSubmit } from './pageForms';

const STATUS_ID = 'change-password-status';

/** Ties the shown message to the field it is about. */
function markInvalid(id: string, invalid: boolean): void {
  const field = document.getElementById(id);
  if (invalid) {
    field?.setAttribute('aria-invalid', 'true');
    field?.setAttribute('aria-describedby', STATUS_ID);
    field?.focus();
  } else {
    field?.removeAttribute('aria-invalid');
    field?.removeAttribute('aria-describedby');
  }
}

function initPasswordForm(form: HTMLFormElement | null): void {
  const status = document.getElementById(STATUS_ID);
  for (const id of ['current-password', 'confirm-password']) {
    document.getElementById(id)?.addEventListener('input', () => markInvalid(id, false));
  }
  onSubmit(form, 'Updating…', async () => {
    markInvalid('current-password', false);
    markInvalid('confirm-password', false);
    const newPassword = inputValue('new-password');
    if (newPassword !== inputValue('confirm-password')) {
      setStatus(status, 'New passwords do not match.', 'danger');
      markInvalid('confirm-password', true);
      return;
    }
    try {
      const { signed_out: signedOut } = await sendPostRequest('/api/users/change-password', {
        currentPassword: inputValue('current-password'),
        newPassword,
      });
      const next = signedOut
        ? 'Sign in again with the new password.'
        : 'Your other sessions were signed out.';
      setStatus(status, `Password updated. ${next}`, 'success');
      form?.reset();
    } catch (error) {
      const unconfirmed =
        'The result could not be confirmed. Your password may have changed; sign in with the new password to check.';
      setStatus(status, failureText(error, unconfirmed), 'danger');
      if (error instanceof ApiError && error.status === 401) markInvalid('current-password', true);
      else status?.focus();
    }
  });
}

function storedTheme(): string | null {
  try {
    return localStorage.getItem('3rr.theme');
  } catch {
    return null; // Storage is blocked.
  }
}

function currentTheme(): string {
  const theme = document.documentElement.getAttribute('data-theme') ?? storedTheme();
  return theme === 'light' ? 'light' : 'dark';
}

function initThemeChoice(): void {
  const buttons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#theme-radiogroup [data-theme-value]')
  );
  const show = (): void => {
    buttons.forEach((button) => {
      const active = button.dataset.themeValue === currentTheme();
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    });
  };
  const choose = (button: HTMLButtonElement | undefined): void => {
    const theme = button?.dataset.themeValue;
    if (!theme) return;
    document.documentElement.setAttribute('data-theme', theme);
    let saved = 'Theme saved for this browser.';
    try {
      localStorage.setItem('3rr.theme', theme);
    } catch {
      saved = 'Theme changed for this page only; the browser blocks saving it.';
    }
    show();
    setStatus(document.getElementById('theme-status'), saved, 'success');
  };
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => choose(button));
    button.addEventListener('keydown', (event) => {
      const next = {
        ArrowLeft: index - 1,
        ArrowUp: index - 1,
        ArrowRight: index + 1,
        ArrowDown: index + 1,
        Home: 0,
        End: buttons.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = buttons[(next + buttons.length) % buttons.length];
      choose(target);
      target?.focus();
    });
  });
  document.getElementById('theme-toggle')?.addEventListener('click', show);
  show();
}

export function initSettingsPage(form: HTMLFormElement): void {
  initPasswordForm(form);
  initThemeChoice();
}
