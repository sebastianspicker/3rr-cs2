/** Browser helpers for same-origin authenticated panel requests and feedback. */
export interface ApiResponse {
  message: string;
  output?: string;
  command_sent?: boolean;
  history_recorded?: boolean;
  partial?: boolean;
  /** `none`: the server had no round backup to restore. */
  backup_state?: 'listed' | 'none' | 'unknown';
  raw_output?: string;
  /** A saved password change whose session could not be renewed. */
  signed_out?: boolean;
}

export interface ApiErrorDetails {
  error?: string;
  message?: string;
  outcome?: 'not_sent' | 'unknown';
  applied_commands?: string[];
  failed_command_index?: number;
  failure_reason?: string;
  failed_command?: string;
  [key: string]: unknown;
}

const OUTCOME_GUIDANCE = {
  not_sent: 'Command was not sent.',
  unknown: 'Outcome unknown. Check server state before sending again.',
};

/** Joins what the panel reported into sentences: message, progress, reason, what to do next. */
function describeFailure(message: string, details: ApiErrorDetails): string {
  const parts = [message];
  if (Array.isArray(details.applied_commands) && details.applied_commands.length) {
    parts.push(`Sent before the failure: ${details.applied_commands.join(', ')}`);
  }
  if (typeof details.failed_command === 'string') {
    parts.push(`Failed command: ${details.failed_command}`);
  }
  if (typeof details.failure_reason === 'string') parts.push(`Reason: ${details.failure_reason}`);
  if (details.outcome) parts.push(OUTCOME_GUIDANCE[details.outcome]);
  return parts.map((part) => (/[.!?…]$/.test(part) ? part : `${part}.`)).join(' ');
}

export class ApiError extends Error {
  readonly outcome?: 'not_sent' | 'unknown';
  constructor(
    message: string,
    readonly status: number,
    readonly details: ApiErrorDetails = {}
  ) {
    super(describeFailure(message, details));
    this.name = 'ApiError';
    this.outcome = details.outcome;
  }
}

/** For requests that change panel data: `unconfirmed` replaces the advice about server state. */
export function failureText(error: unknown, unconfirmed: string): string {
  if (error instanceof ApiError && error.outcome !== 'unknown') return error.message;
  return unconfirmed;
}

type JsonMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const apiRequestTimeoutMs = 15_000;
export const SESSION_EXPIRED_URL = '/?expired=1';

interface JsonRequestOptions {
  method?: JsonMethod;
  data?: Record<string, unknown>;
}

function csrfHeaders(): Record<string, string> {
  const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
  return csrfToken ? { 'X-CSRF-Token': csrfToken } : {};
}

function requestSameOrigin(endpoint: string, init: RequestInit): Promise<Response> {
  const url = new URL(endpoint, window.location.origin);
  if (url.origin !== window.location.origin) {
    throw new TypeError('API requests must remain on the panel origin');
  }

  return new Promise<Response>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(init.method ?? 'GET', `${url.pathname}${url.search}`);
    new Headers(init.headers).forEach((value, name) => {
      request.setRequestHeader(name, value);
    });
    request.responseType = 'text';
    request.timeout = apiRequestTimeoutMs;
    request.onload = () => {
      resolve(
        new Response(request.responseText, {
          status: request.status,
          statusText: request.statusText,
        })
      );
    };
    request.onerror = () => {
      reject(
        new ApiError('Network request failed.', 0, {
          outcome: init.method === 'GET' ? undefined : 'unknown',
        })
      );
    };
    request.ontimeout = () => {
      reject(
        new ApiError('Request timed out.', 0, {
          outcome: init.method === 'GET' ? undefined : 'unknown',
        })
      );
    };
    request.send(typeof init.body === 'string' ? init.body : null);
  });
}

export async function fetchJson<T>(endpoint: string, options: JsonRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const init: RequestInit = { method, headers: { Accept: 'application/json' } };
  if (method !== 'GET') {
    init.headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...csrfHeaders(),
    };
  }
  if (options.data !== undefined) {
    init.body = JSON.stringify(options.data);
  }

  const resp = await requestSameOrigin(endpoint, init);
  // Without a readable reply nobody knows whether a command went through.
  const unreadable: ApiErrorDetails = method === 'GET' ? {} : { outcome: 'unknown' };
  let body: unknown;
  try {
    body = await resp.json();
  } catch {
    if (resp.ok) throw new ApiError('The panel sent an unreadable reply.', resp.status, unreadable);
    throw new ApiError(
      `Request failed (${resp.status})`,
      resp.status,
      resp.status >= 500 ? unreadable : {}
    );
  }
  if (resp.ok) return body as T;

  const details = (body && typeof body === 'object' ? body : {}) as ApiErrorDetails;
  // Only the session check answers "Unauthorized"; a wrong password is a 401 as well.
  if (resp.status === 401 && details.error === 'Unauthorized') {
    window.location.assign(SESSION_EXPIRED_URL);
    throw new ApiError('Session expired. Redirecting to sign in…', resp.status);
  }
  if (details.error === 'Invalid CSRF token') {
    throw new ApiError('This page is out of date. Reload it and try again.', resp.status);
  }
  throw new ApiError(
    details.error || details.message || `Request failed (${resp.status})`,
    resp.status,
    details
  );
}

export async function sendPostRequest(
  endpoint: string,
  data: Record<string, unknown> = {}
): Promise<ApiResponse> {
  return fetchJson<ApiResponse>(endpoint, { method: 'POST', data });
}

export function initToast(): void {
  if (!document.getElementById('cs-toast-container')) {
    const container = document.createElement('div');
    container.id = 'cs-toast-container';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
}

export function toastError(fallback: string) {
  return (error: unknown): void => {
    showToast(error instanceof Error ? error.message : fallback, 'error');
  };
}

/** `fallbackId` names the control that takes the focus when the action removes the button. */
export function withLoading(
  btn: HTMLButtonElement | null,
  action: () => Promise<void>,
  fallbackId?: string
): void {
  const hadFocus = btn !== null && document.activeElement === btn;
  if (btn) {
    btn.disabled = true;
    btn.classList.add('btn-loading');
  }
  action()
    .catch(() => {
      /* caller already handles errors via .catch(toastError(...)) */
    })
    .finally(() => {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('btn-loading');
        // Disabling the button dropped the focus; give it back unless it moved on.
        if (hadFocus && document.activeElement === document.body) {
          const gone = btn.isConnected === false || btn.offsetParent === null;
          (gone && fallbackId ? document.getElementById(fallbackId) : btn)?.focus();
        }
      }
    });
}

/** Moves the focus only if it got lost, never away from where somebody works now. */
export function restoreFocus(target: HTMLElement | null, within?: HTMLElement | null): void {
  const active = document.activeElement;
  if (active === document.body || within?.contains(active)) target?.focus();
}

/** One operator action: busy button, request, then a toast with the reply or the failure. */
export function runAction(
  button: HTMLButtonElement | null,
  endpoint: string,
  data: Record<string, unknown>,
  onSuccess?: (reply: ApiResponse) => void | Promise<void>
): void {
  if (button?.disabled) return;
  withLoading(button, async () => {
    try {
      const reply = await sendPostRequest(endpoint, data);
      const neutral = reply.partial || reply.backup_state === 'none';
      showToast(reply.message, neutral ? 'info' : 'success');
      await onSuccess?.(reply);
    } catch (error) {
      toastError('The request failed.')(error);
    }
  });
}

const MAX_TOASTS = 4;

/** Shows a message inside the page, for results that belong to one form or list. */
export function setStatus(
  element: HTMLElement | null,
  message: string,
  tone: 'success' | 'danger' | 'secondary'
): void {
  if (!element) return;
  element.textContent = message;
  element.classList.remove('alert-success', 'alert-danger', 'alert-secondary');
  element.classList.add(`alert-${tone}`);
  element.hidden = false;
}

export function showToast(msg: string, type: 'success' | 'error' | 'info'): void {
  const container = document.getElementById('cs-toast-container');
  if (!container) return;
  const visible = Array.from(container.children);
  if (type === 'error' && visible.some((toast) => toast.firstChild?.textContent === msg)) return;
  visible.slice(0, Math.max(0, visible.length - MAX_TOASTS + 1)).forEach((toast) => toast.remove());
  const t = document.createElement('div');
  t.className = `cs-toast cs-toast--${type}`;
  t.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const message = document.createElement('span');
  message.textContent = msg;
  t.appendChild(message);
  const dismiss = () => {
    t.classList.remove('cs-toast--visible');
    setTimeout(() => {
      t.remove();
    }, 220);
  };
  if (type === 'error') {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'cs-toast-dismiss';
    close.setAttribute('aria-label', 'Dismiss error');
    close.textContent = 'Dismiss';
    close.addEventListener('click', dismiss);
    t.appendChild(close);
  }
  container.appendChild(t);
  requestAnimationFrame(() => {
    t.classList.add('cs-toast--visible');
  });
  if (type !== 'error') setTimeout(dismiss, 3000);
}

interface ConfirmDialogElements {
  overlay: HTMLDivElement;
  cancelBtn: HTMLButtonElement;
  confirmBtn: HTMLButtonElement;
}

interface ConfirmDialogSession {
  elements: ConfirmDialogElements;
  previouslyFocusedHTML: HTMLElement | null;
  keyHandler: (event: KeyboardEvent) => void;
  resolve: (result: boolean) => void;
}

function buildConfirmDialog(message: string, confirmLabel: string): ConfirmDialogElements {
  const overlay = document.createElement('div');
  overlay.className = 'cs-modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'cs-modal-msg');

  const modal = document.createElement('div');
  modal.className = 'cs-modal';
  const msgEl = document.createElement('p');
  msgEl.className = 'cs-modal-message';
  msgEl.id = 'cs-modal-msg';
  msgEl.textContent = message;

  const actions = document.createElement('div');
  actions.className = 'cs-modal-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'btn btn-secondary cs-modal-cancel';
  cancelBtn.textContent = 'Cancel';
  const confirmBtn = document.createElement('button');
  confirmBtn.className = 'btn btn-danger cs-modal-confirm';
  confirmBtn.textContent = confirmLabel;

  actions.append(cancelBtn, confirmBtn);
  modal.append(msgEl, actions);
  overlay.appendChild(modal);
  return { overlay, cancelBtn, confirmBtn };
}

function cleanupConfirmDialog(session: ConfirmDialogSession, result: boolean): void {
  session.elements.cancelBtn.disabled = true;
  session.elements.confirmBtn.disabled = true;
  document.removeEventListener('keydown', session.keyHandler);
  session.elements.overlay.remove();
  session.previouslyFocusedHTML?.focus();
  session.resolve(result);
}

function waitForConfirmResult(
  elements: ConfirmDialogElements,
  previouslyFocusedHTML: HTMLElement | null
): Promise<boolean> {
  return new Promise((resolve) => {
    const focusableButtons = [elements.cancelBtn, elements.confirmBtn];
    const session: ConfirmDialogSession = {
      elements,
      previouslyFocusedHTML,
      resolve,
      keyHandler: () => {},
    };
    const cleanup = (result: boolean) => cleanupConfirmDialog(session, result);
    session.keyHandler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cleanup(false);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const index = document.activeElement === elements.cancelBtn ? 0 : 1;
        const next = event.shiftKey
          ? (index - 1 + focusableButtons.length) % focusableButtons.length
          : (index + 1) % focusableButtons.length;
        focusableButtons.at(next)?.focus();
      }
    };

    elements.overlay.addEventListener('click', (event) => {
      // The second half of a double click belongs to the control that opened the dialog.
      if (event.detail > 1) return;
      if (event.target === elements.confirmBtn) cleanup(true);
      else if (event.target === elements.cancelBtn || event.target === elements.overlay)
        cleanup(false);
    });
    document.addEventListener('keydown', session.keyHandler);
  });
}

export function showConfirm(message: string, confirmLabel = 'Confirm'): Promise<boolean> {
  const elements = buildConfirmDialog(message, confirmLabel);
  const previouslyFocusedHTML = document.activeElement as HTMLElement | null;
  document.body.appendChild(elements.overlay);
  elements.cancelBtn.focus();
  return waitForConfirmResult(elements, previouslyFocusedHTML);
}
