/** Local setup intent and explicit observation; never treats command acceptance as live state. */
import { el, setHidden, setMessage, setText, type LiveStatusResponse } from './manageShared';
import { formatTime } from './time';

export interface SessionSetup {
  server_id: string;
  game_type: string;
  game_mode: string;
  selectedMap: string;
  team1: string;
  team2: string;
}

let latest: LiveStatusResponse | undefined;
let submitted: SessionSetup | undefined;
let requestedAt = '';
let refreshStatus: (() => Promise<LiveStatusResponse | undefined>) | undefined;
let checking = false;
let setupFailed = false;
let submissionGeneration = 0;
/** Time of the observation that was current when the setup was sent. */
let observedBeforeSetup: string | null | undefined;

export function titleCase(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

/** `status` may report a Workshop map by its bare name, without the `workshop/<id>/` prefix. */
export function observedMapMatches(
  observed: string | null | undefined,
  requested: string
): boolean {
  if (!observed) return false;
  if (observed === requested) return true;
  return !observed.includes('/') && observed === requested.slice(requested.lastIndexOf('/') + 1);
}

function playerObservation(data: LiveStatusResponse): string {
  return `${data.humans ?? 'Unknown'} humans · ${data.bots ?? 'unknown'} bots`;
}

export function recordSessionObservation(data: LiveStatusResponse): void {
  latest = data;
  const count =
    data.humans === null ? 'Player count not observed' : `${data.humans} players observed`;
  setText('setup-player-warning', count);
  // Compares two server times; a cached reply from before the setup stays "previous".
  if (data.observed_at && data.observed_at !== observedBeforeSetup) observedBeforeSetup = undefined;
  setText(
    'session-observation-label',
    observedBeforeSetup === undefined ? 'Observed' : 'Previous observation'
  );
  const submit = el<HTMLButtonElement>('#send-setup-commands');
  if (submit && !el<HTMLFieldSetElement>('#setup-fields')?.disabled) {
    submit.textContent = `Send setup to ${el('#manage-title')?.textContent ?? 'this server'}`;
  }
}

export function setSessionRefresh(refresh: () => Promise<LiveStatusResponse | undefined>): void {
  refreshStatus = refresh;
}

export function beginSessionSetup(): void {
  submissionGeneration += 1;
  const step = el<HTMLButtonElement>('#session-step-result');
  if (step) step.disabled = true;
}

/** The setup was refused and nothing was sent: an earlier result can be opened again. */
export function cancelSessionSetup(): void {
  const step = el<HTMLButtonElement>('#session-step-result');
  if (step) step.disabled = !submitted;
}

/** Highlights the step the Setup tab shows; none while another tab is open. */
function markStep(current: 'setup' | 'result' | null): void {
  for (const name of ['setup', 'result'] as const) {
    const step = el(`#session-step-${name}`);
    if (name === current) step?.setAttribute('aria-current', 'step');
    else step?.removeAttribute('aria-current');
  }
}

function showResult(result: boolean, focus = true): void {
  const setup = el('#requested-setup');
  const panel = el('#session-result');
  if (setup) setup.hidden = result;
  if (panel) panel.hidden = !result;
  markStep(result ? 'result' : 'setup');
  document.body.classList.toggle('session-showing-result', result);
  document.querySelectorAll<HTMLElement>('.session-advanced').forEach((section) => {
    section.hidden = result;
  });
  if (focus && !el('#manage-panel-setup')?.hidden)
    el(result ? '#session-result-heading' : '#requested-setup-heading')?.focus();
}

function renderRequested(payload: SessionSetup): void {
  document.querySelectorAll<HTMLElement>('[data-session-requested]').forEach((node) => {
    const key = node.dataset.sessionRequested as keyof SessionSetup;
    const value = payload[key];
    node.textContent =
      key === 'game_type' || key === 'game_mode' ? titleCase(value) : value || 'Keep current name';
  });
}

export function showSessionResult(payload: SessionSetup, error?: string): void {
  submissionGeneration += 1;
  submitted = { ...payload };
  el('#session-result-heading')?.classList.remove('session-map-matched');
  requestedAt = new Date().toLocaleTimeString();
  setupFailed = Boolean(error);
  renderRequested(payload);
  setText('session-requested-at', requestedAt);
  setText('truth-requested-time', requestedAt);
  setText(
    'truth-requested-detail',
    `${payload.game_type} / ${payload.game_mode} / ${payload.selectedMap}`
  );
  setText('session-result-heading', error ? 'Setup may be incomplete' : 'Setup commands sent');
  setText(
    'session-result-description',
    error
      ? 'Some commands may have been applied. Check server state before sending setup again.'
      : 'The request was sent. The live map has not been confirmed.'
  );
  setMessage('session-result-error', error ?? null);
  setText('session-previous-map', latest?.map ?? 'Unknown');
  setText(
    'session-previous-time',
    latest?.observed_at ? formatTime(latest.observed_at) : 'Not observed'
  );
  setText('session-result-players', 'Unknown');
  setText('session-observation-state', 'Awaiting a new observation');
  observedBeforeSetup = latest?.observed_at ?? null;
  setText('session-observation-label', 'Previous observation');
  setHidden('session-pending-result', false);
  setHidden('session-observed-result', true);
  const step = el<HTMLButtonElement>('#session-step-result');
  if (step) step.disabled = false;
  const check = el<HTMLButtonElement>('#session-check-map');
  if (check) {
    check.textContent = 'Check live map';
    check.className = 'btn btn-primary';
  }
  setHidden('session-edit-setup', false);
  setHidden('session-return', true);
  showResult(true);
}

function renderObservation(data: LiveStatusResponse, selection: SessionSetup): void {
  const observed = Boolean(data.map && data.observed_at);
  const matches = observed && observedMapMatches(data.map, selection.selectedMap);
  setText(
    'session-result-heading',
    matches ? 'Requested map observed' : 'Requested map not confirmed'
  );
  setText(
    'session-result-description',
    observed
      ? `The server reported ${data.map} at ${formatTime(data.observed_at)}.`
      : 'The server did not report a map. The requested setup remains unverified.'
  );
  setText('session-observed-map', data.map ?? 'Not reported');
  setText('session-observed-players', playerObservation(data));
  setText('session-comparison-observed', `Observed · ${formatTime(data.observed_at)}`);
  setHidden('session-pending-result', true);
  setHidden('session-observed-result', false);
  el('#session-result-heading')?.classList.toggle('session-map-matched', matches);
  const setupWarning = setupFailed
    ? 'The setup request failed. A matching map does not confirm the other commands.'
    : '';
  setMessage('session-result-error', [setupWarning, data.error].filter(Boolean).join(' ') || null);
  setHidden('session-return', !matches || setupFailed);
  setHidden('session-edit-setup', matches && !setupFailed);
  setText(
    'session-result-status',
    matches
      ? 'Requested map observed. Mode and team names remain unverified.'
      : 'Map not confirmed. Setup has not been sent again.'
  );
  el('#session-result-heading')?.focus();
}

function renderObservationFailure(error: unknown): void {
  setMessage(
    'session-result-error',
    error instanceof Error ? error.message : 'Observation unavailable.'
  );
  setText('session-result-heading', 'Observation unavailable');
  el('#session-result-heading')?.classList.remove('session-map-matched');
  setText(
    'session-result-description',
    'The latest check failed. Previous observations may be stale.'
  );
  setText('session-comparison-observed', 'Previous observation');
  setHidden('session-return', true);
  setHidden('session-edit-setup', false);
  setText('session-result-status', 'Observation failed. Setup has not been sent again.');
}

async function checkMap(): Promise<void> {
  if (!submitted || !refreshStatus || checking) return;
  checking = true;
  const requestGeneration = submissionGeneration;
  const selection = submitted;
  const check = el<HTMLButtonElement>('#session-check-map');
  const doneButton = el<HTMLButtonElement>('#session-return');
  if (doneButton) doneButton.disabled = true;
  if (check) {
    check.disabled = true;
    check.textContent = 'Checking live map…';
  }
  setText('session-result-status', 'Checking the live map.');
  try {
    const data = await refreshStatus();
    if (requestGeneration !== submissionGeneration) return;
    if (!data) throw new Error('The observation could not be completed. Refresh to check again.');
    renderObservation(data, selection);
  } catch (error) {
    if (requestGeneration === submissionGeneration) renderObservationFailure(error);
  } finally {
    checking = false;
    if (doneButton) doneButton.disabled = false;
    if (check) {
      check.disabled = false;
      if (requestGeneration === submissionGeneration) {
        check.textContent = 'Refresh observation';
        check.className = 'btn btn-secondary';
      }
    }
  }
}

export function initSessionFlow(): void {
  document.addEventListener('manage:tab', (event) => {
    const result = document.body.classList.contains('session-showing-result');
    const tab = (event as CustomEvent<string>).detail;
    markStep(tab !== 'setup' ? null : result ? 'result' : 'setup');
  });
  const showSetup = (): void => {
    el<HTMLButtonElement>('[data-manage-tab="setup"]')?.click();
    showResult(false);
  };
  el('#session-step-setup')?.addEventListener('click', showSetup);
  el('#session-edit-setup')?.addEventListener('click', showSetup);
  el('#session-step-result')?.addEventListener('click', () => {
    if (!submitted) return;
    el<HTMLButtonElement>('[data-manage-tab="setup"]')?.click();
    showResult(true);
  });
  el('#session-check-map')?.addEventListener('click', () => {
    void checkMap();
  });
  el('#session-return')?.addEventListener('click', () => {
    showSetup();
    el('#manage-title')?.focus();
  });
}
