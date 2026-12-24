/** Wires match, scrim and practice controls: single actions and settings with fixed values. */
import { runAction, showToast } from './common';
import { buttonOf, confirmAction, el, on } from './manageShared';

interface ServerAction {
  id: string;
  endpoint: string;
  data?: Record<string, unknown>;
  /** Asked first where a misclick would disturb a running match; the server name follows. */
  question?: string;
  note?: string;
}

const ACTIONS: ServerAction[] = [
  { id: 'pause_game', endpoint: 'pause', question: 'Pause the game on' },
  { id: 'unpause_game', endpoint: 'unpause', question: 'Unpause the game on' },
  {
    id: 'restart_game',
    endpoint: 'restart',
    question: 'Restart the game on',
    note: 'Scores and rounds are reset.',
  },
  { id: 'start_warmup', endpoint: 'start-warmup', question: 'Start warmup on' },
  { id: 'knife_start', endpoint: 'start-knife', question: 'Start a knife round on' },
  { id: 'swap_team', endpoint: 'swap-team', question: 'Swap the teams on' },
  { id: 'scramble_teams', endpoint: 'scramble-teams', question: 'Scramble the teams on' },
  { id: 'matchzy_match', endpoint: 'matchzy-match', question: 'Start the match on' },
  { id: 'matchzy_abort', endpoint: 'matchzy-abort', question: 'Abort the current match on' },
  { id: 'matchzy_practice', endpoint: 'matchzy-practice', question: 'Start practice mode on' },
  {
    id: 'matchzy_exitprac',
    endpoint: 'matchzy-exitprac',
    question: 'Leave practice mode on',
    note: 'This loads the warmup settings.',
  },
  { id: 'matchzy_playout', endpoint: 'matchzy-playout', question: 'Switch playout on or off on' },
  { id: 'matchzy_coach_ct', endpoint: 'matchzy-coach', data: { side: 'ct' } },
  { id: 'matchzy_coach_t', endpoint: 'matchzy-coach', data: { side: 't' } },
  { id: 'rtd_force_roll', endpoint: 'rtd-force-roll', question: 'Roll the dice for everyone on' },
  { id: 'add_bot', endpoint: 'add-bot' },
  { id: 'kill_bots', endpoint: 'kill-bots' },
  { id: 'kick_all_bots', endpoint: 'kick-all-bots' },
  { id: 'bot_add_ct', endpoint: 'bot-add-ct' },
  { id: 'bot_add_t', endpoint: 'bot-add-t' },
  { id: 'bot_kick_ct', endpoint: 'bot-kick-ct' },
  { id: 'bot_kick_t', endpoint: 'bot-kick-t' },
  { id: 'noclip_btn', endpoint: 'noclip' },
  { id: 'rethrow_nade_btn', endpoint: 'rethrow-grenade' },
  { id: 'give_flash', endpoint: 'give-weapon', data: { weapon: 'weapon_flashbang' } },
  { id: 'give_smoke', endpoint: 'give-weapon', data: { weapon: 'weapon_smokegrenade' } },
  { id: 'give_he', endpoint: 'give-weapon', data: { weapon: 'weapon_hegrenade' } },
  { id: 'give_molotov', endpoint: 'give-weapon', data: { weapon: 'weapon_molotov' } },
  { id: 'give_decoy', endpoint: 'give-weapon', data: { weapon: 'weapon_decoy' } },
  { id: 'give_incen', endpoint: 'give-weapon', data: { weapon: 'weapon_incgrenade' } },
];

/** Endpoint of each `data-setting` in the views; its buttons carry the value to send. */
const SETTINGS = new Map([
  ['limitteams', 'limitteams-toggle'],
  ['autoteam', 'autoteam-toggle'],
  ['friendlyfire', 'friendlyfire-toggle'],
  ['autokick', 'autokick-toggle'],
  ['maxrounds', 'set-maxrounds'],
  ['overtime', 'set-overtime'],
  ['cheats', 'cheats-toggle'],
  ['free_armor', 'free-armor-toggle'],
  ['buy_anywhere', 'buy-anywhere-toggle'],
  ['respawn', 'respawn-toggle'],
  ['damage_print', 'damage-print-toggle'],
  ['infinite_ammo', 'infinite-ammo-toggle'],
  ['random_rounds', 'random-rounds-toggle'],
  ['rtd', 'rtd-toggle'],
  ['grenade_trail', 'grenade-trajectory-toggle'],
  ['show_impacts', 'show-impacts-toggle'],
  ['freezetime', 'set-freezetime'],
  ['buytime', 'set-buytime'],
  ['roundtime', 'set-roundtime'],
  ['startmoney', 'set-startmoney'],
  ['bot_difficulty', 'bot-difficulty'],
]);

function settingData(setting: string, value: number): Record<string, unknown> {
  if (setting !== 'overtime') return { value };
  if (value === 0) return { enable: 0 };
  const length = el<HTMLInputElement>('input[name="ot_rounds"]:checked');
  return { enable: 1, ot_rounds: Number(length?.value ?? 6) };
}

function bindSetting(serverId: string, button: HTMLButtonElement): void {
  const setting = button.dataset.setting ?? '';
  const endpoint = SETTINGS.get(setting);
  if (!endpoint) return;
  button.addEventListener('click', () => {
    const data = { server_id: serverId, ...settingData(setting, Number(button.dataset.value)) };
    runAction(button, `/api/${endpoint}`, data, () => {
      // Marks the last value sent; the server does not report these settings.
      document.querySelectorAll(`[data-setting="${setting}"]`).forEach((other) => {
        other.setAttribute('aria-pressed', String(other === button));
      });
    });
  });
}

function bindAction(serverId: string, action: ServerAction): void {
  on(`#${action.id}`, 'click', (event) => {
    const button = buttonOf(event);
    const send = (): void =>
      runAction(button, `/api/${action.endpoint}`, { server_id: serverId, ...action.data });
    if (!action.question) return send();
    void confirmAction(action.question, button, action.note).then((confirmed) => {
      if (confirmed) send();
    });
  });
}

function bindMatchFile(serverId: string): void {
  const input = el<HTMLInputElement>('#matchzy_match_file_input');
  const button = el<HTMLButtonElement>('#matchzy_load_match_file_btn');
  if (!input || !button) return;
  button.addEventListener('click', () => {
    const filename = input.value.trim();
    if (!filename) {
      showToast('Enter a filename, for example match.json.', 'info');
      input.focus();
      return;
    }
    void confirmAction(`Load the match file ${filename} on`, button).then((confirmed) => {
      if (!confirmed) return;
      runAction(button, '/api/matchzy-load-match-file', { server_id: serverId, filename }, () => {
        if (input.value.trim() === filename) input.value = '';
      });
    });
  });
}

export function initServerControls(serverId: string): void {
  ACTIONS.forEach((action) => bindAction(serverId, action));
  document
    .querySelectorAll<HTMLButtonElement>('[data-setting]')
    .forEach((button) => bindSetting(serverId, button));
  bindMatchFile(serverId);
}
