/** Verifies and saves a server endpoint from the add-server page. */
import { failureText, sendPostRequest, setStatus } from './common';
import { inputValue, onSubmit } from './pageForms';

function lockForm(form: HTMLFormElement, cancel: HTMLElement | null, locked: boolean): void {
  form.querySelectorAll('input').forEach((input) => {
    input.readOnly = locked;
  });
  if (locked) {
    cancel?.setAttribute('aria-disabled', 'true');
    cancel?.setAttribute('tabindex', '-1');
  } else {
    cancel?.removeAttribute('aria-disabled');
    cancel?.removeAttribute('tabindex');
  }
}

export function initAddServerPage(form: HTMLFormElement): void {
  const status = document.getElementById('add-server-status');
  const cancel = document.getElementById('add-server-cancel');
  cancel?.addEventListener('click', (event) => {
    if (form.getAttribute('aria-busy') === 'true') event.preventDefault();
  });
  onSubmit(form, 'Verifying RCON…', async () => {
    setStatus(status, 'Connecting to the server and verifying RCON credentials…', 'secondary');
    lockForm(form, cancel, true);
    try {
      await sendPostRequest('/api/add-server', {
        server_ip: inputValue('serverIP'),
        server_port: inputValue('serverPort'),
        rcon_password: inputValue('rconPassword'),
      });
      window.location.assign('/servers');
    } catch (error) {
      const unconfirmed =
        'The result could not be confirmed. Check the fleet before adding this server again.';
      setStatus(status, failureText(error, unconfirmed), 'danger');
      status?.focus();
    } finally {
      lockForm(form, cancel, false);
    }
  });
}
