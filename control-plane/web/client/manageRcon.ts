/** Coordinates explicit RCON commands, debounced suggestions, and bounded history. */
import {
  ApiError,
  fetchJson,
  runAction,
  sendPostRequest,
  showToast,
  toastError,
  withLoading,
} from './common';
import {
  buttonOf,
  confirmAction,
  el,
  on,
  setText,
  type AutocompleteResponse,
  type RconHistoryResponse,
  type RconHistoryRow,
} from './manageShared';
import { renderSuggestions } from './manageRconSuggestions';
import { createCommandRecall } from './manageRconRecall';
import { createSuggestGate } from './manageRconSuggestGate';
import { renderRconCommandResult } from './manageRconResult';
import { formatTime } from './time';

const SUGGESTION_LIMIT = 12;
/** The server keeps this many commands per operator and server. */
const HISTORY_LIMIT = 50;

function autocompleteQuery(input: HTMLInputElement | null): string {
  return input ? input.value.trim() : '';
}

function autocompleteParams(query: string, refresh: boolean): URLSearchParams {
  const params = new URLSearchParams({ q: query, limit: String(SUGGESTION_LIMIT) });
  if (refresh) params.set('refresh', '1');
  return params;
}

export function initRconControls(serverId: string): void {
  const rconInput = el<HTMLInputElement>('#rconInput');
  const suggestionsBox = el<HTMLDivElement>('#rconSuggestions');
  const historyList = el<HTMLDivElement>('#rconHistoryList');
  let suggestTimer: ReturnType<typeof setTimeout> | undefined;
  const recall = createCommandRecall();
  const suggestGate = createSuggestGate();
  // Bumped whenever the text is settled, so a late reply cannot reopen the list.
  let suggestSeq = 0;
  /** The last complete reply: a longer query is a subset of it and needs no request. */
  let completeReply: { query: string; suggestions: string[] } | undefined;
  let history: RconHistoryRow[] | null = [];

  function stopSuggesting(): void {
    suggestSeq++;
    if (suggestTimer) clearTimeout(suggestTimer);
  }

  function showSuggestions(suggestions: string[]): void {
    renderSuggestions(suggestionsBox, suggestions);
    const count = suggestions.length;
    setText(
      'rcon-command-status',
      count ? `${count} suggestion${count === 1 ? '' : 's'}` : 'No suggestions'
    );
  }

  /** Mirrors what the server stored, without another request per command. */
  function noteSent(command: string): void {
    recall.remember(command);
    if (!history) {
      void loadHistory();
      return;
    }
    const known = history.find((item) => item.command === command);
    const sent = {
      id: known?.id ?? 0,
      command,
      use_count: (known?.use_count ?? 0) + 1,
      last_used_at: new Date().toISOString(),
    };
    renderHistory([sent, ...history.filter((item) => item !== known)].slice(0, HISTORY_LIMIT));
  }

  async function loadSuggestions(refresh = false): Promise<void> {
    const seq = ++suggestSeq;
    const q = autocompleteQuery(rconInput);
    if (!refresh && q.length < 2) {
      renderSuggestions(suggestionsBox, []);
      return;
    }
    if (!refresh && completeReply && q.toLowerCase().includes(completeReply.query)) {
      const query = q.toLowerCase();
      showSuggestions(
        completeReply.suggestions.filter((command) => command.toLowerCase().includes(query))
      );
      return;
    }
    // Typing must not keep hitting an endpoint that is rate limiting us; Suggest still works.
    if (!refresh && !suggestGate.canRequest(Date.now())) return;
    try {
      const params = autocompleteParams(q, refresh);
      const data = await fetchJson<AutocompleteResponse>(
        `/api/rcon/autocomplete/${serverId}?${params.toString()}`
      );
      if (seq !== suggestSeq) return;
      showSuggestions(data.suggestions);
      completeReply =
        data.error || data.suggestions.length >= SUGGESTION_LIMIT
          ? undefined
          : { query: q.toLowerCase(), suggestions: data.suggestions };
      if (refresh && !data.suggestions.length && !data.error)
        showToast('No matching commands.', 'info');
      if (data.error)
        reportSuggestFailure(undefined, `Autocomplete warning: ${data.error}`, 'info', refresh);
      else suggestGate.onSuccess();
    } catch (err) {
      if (seq !== suggestSeq) return;
      renderSuggestions(suggestionsBox, []);
      const status = err instanceof ApiError ? err.status : undefined;
      const message = err instanceof Error ? err.message : 'Autocomplete failed.';
      reportSuggestFailure(status, message, 'error', refresh);
    }
  }

  // The gate decides whether a typing-triggered failure is worth a toast; an explicit refresh always is.
  function reportSuggestFailure(
    status: number | undefined,
    message: string,
    type: 'info' | 'error',
    refresh: boolean
  ): void {
    if (suggestGate.onFailure(status, Date.now()) || refresh) showToast(message, type);
  }

  function renderHistory(commands: RconHistoryRow[] | null): void {
    history = commands;
    if (!historyList) return;
    historyList.replaceChildren();
    if (commands === null) {
      const error = document.createElement('p');
      error.className = 'empty-state';
      error.textContent = 'RCON sent-command history unavailable.';
      historyList.appendChild(error);
      return;
    }
    if (!commands.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'No commands sent yet. Your command history appears here.';
      historyList.appendChild(empty);
      return;
    }
    commands.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'compact-row';
      const main = document.createElement('div');
      main.className = 'compact-row-main';
      const title = document.createElement('div');
      title.className = 'compact-row-title';
      title.textContent = item.command;
      const meta = document.createElement('div');
      meta.className = 'compact-row-meta';
      meta.textContent = `${item.use_count} use${item.use_count === 1 ? '' : 's'} · last ${formatTime(item.last_used_at)}`;
      main.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'row-actions';
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'btn btn-secondary btn-sm';
      use.textContent = 'Use';
      use.dataset.historyCommand = item.command;
      actions.appendChild(use);
      row.append(main, actions);
      historyList.appendChild(row);
    });
  }

  async function loadHistory(): Promise<void> {
    try {
      const data = await fetchJson<RconHistoryResponse>(`/api/rcon/history/${serverId}`);
      recall.setHistory(data.commands.map((item) => item.command));
      renderHistory(data.commands);
    } catch (err) {
      renderHistory(null);
      showToast(
        err instanceof Error ? err.message : 'RCON sent-command history unavailable.',
        'error'
      );
    }
  }

  function sendSayMessage(): void {
    const input = el<HTMLInputElement>('#say_input');
    const message = input?.value.trim() ?? '';
    if (!message) {
      showToast('Enter a message first.', 'info');
      return;
    }
    // The button stays disabled until the reply, so a second Enter sends nothing.
    const button = el<HTMLButtonElement>('#say_input_btn');
    runAction(button, '/api/say-admin', { server_id: serverId, message }, () => {
      if (input?.value.trim() === message) input.value = '';
    });
  }
  on('#say_input_btn', 'click', sendSayMessage);
  el('#say_input')?.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') {
      e.preventDefault();
      sendSayMessage();
    }
  });

  // The input keeps the command until it succeeds, so a second Enter must not resend it.
  function sendRconCommand(): void {
    const btn = el<HTMLButtonElement>('#rconInputBtn');
    if (btn?.disabled) return;
    const cmd = rconInput?.value.trim() ?? '';
    if (!cmd) {
      showToast('Enter a command first.', 'info');
      return;
    }
    withLoading(btn, () =>
      sendPostRequest('/api/rcon', { server_id: serverId, command: cmd })
        .then((d) => {
          noteSent(cmd);
          if (rconInput && rconInput.value.trim() === cmd) rconInput.value = '';
          suggestSeq++;
          renderSuggestions(suggestionsBox, []);
          renderRconCommandResult(cmd, d);
        })
        .catch((error: unknown) => {
          // It may have reached the server, which then keeps it in the history as well.
          if (error instanceof ApiError && error.outcome === 'unknown') noteSent(cmd);
          toastError('RCON command failed.')(error);
        })
    );
  }
  on('#rconInputBtn', 'click', sendRconCommand);
  rconInput?.addEventListener('keydown', (e) => {
    const key = (e as KeyboardEvent).key;
    if (key === 'Enter') {
      e.preventDefault();
      sendRconCommand();
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const next = key === 'ArrowUp' ? recall.older(rconInput.value) : recall.newer();
      if (next === null) return;
      e.preventDefault();
      rconInput.value = next;
      rconInput.setSelectionRange(next.length, next.length);
    }
  });
  rconInput?.addEventListener('input', () => {
    recall.reset();
    if (suggestTimer) clearTimeout(suggestTimer);
    suggestTimer = setTimeout(() => {
      void loadSuggestions(false);
    }, 250);
  });
  on('#rconSuggestRefreshBtn', 'click', (event) => {
    withLoading(buttonOf(event), () => loadSuggestions(true));
  });

  suggestionsBox?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-suggestion]');
    const suggestion = button?.dataset.suggestion;
    if (!suggestion || !rconInput) return;
    rconInput.value = suggestion;
    stopSuggesting();
    recall.reset();
    rconInput.focus();
    renderSuggestions(suggestionsBox, []);
  });

  historyList?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      '[data-history-command]'
    );
    const command = button?.dataset.historyCommand;
    if (!command || !rconInput) return;
    rconInput.value = command;
    stopSuggesting();
    recall.reset();
    rconInput.focus();
  });

  on('#rconHistoryClearBtn', 'click', (event) => {
    const button = buttonOf(event);
    void confirmAction('Clear your sent commands for', button).then((confirmed) => {
      if (!confirmed) return;
      withLoading(button, () =>
        fetchJson<{ message: string }>(`/api/rcon/history/${serverId}`, { method: 'DELETE' })
          .then((d) => {
            showToast(d.message, 'success');
            recall.clear();
            renderHistory([]);
          })
          .catch(toastError('Clear history failed.'))
      );
    });
  });

  on('#rconClearBtn', 'click', () => {
    const rconResultText = el<HTMLElement>('#rconResultText');
    if (rconResultText) rconResultText.textContent = '';
  });

  void loadHistory();
}
