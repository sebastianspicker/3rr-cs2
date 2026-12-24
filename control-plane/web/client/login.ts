/** Signs in from the login page. */
import { ApiError, failureText, sendPostRequest, SESSION_EXPIRED_URL, setStatus } from './common';
import { inputValue, onSubmit } from './pageForms';

export function initLoginPage(form: HTMLFormElement): void {
  const status = document.getElementById('error-msg');
  onSubmit(form, 'Signing in…', async () => {
    if (status) status.hidden = true;
    try {
      await sendPostRequest('/auth/login', {
        username: inputValue('username'),
        password: inputValue('password'),
      });
      window.location.assign('/servers');
    } catch (error) {
      // The session behind this page is gone; a fresh page brings a new one.
      if (error instanceof ApiError && error.status === 403) {
        window.location.assign(SESSION_EXPIRED_URL);
        return;
      }
      setStatus(status, failureText(error, 'The panel did not answer. Try again.'), 'danger');
      status?.focus();
    }
  });
}
