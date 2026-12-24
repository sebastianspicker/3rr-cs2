/** Shared DOM, event, and response contracts for the management-page modules. */
import { showConfirm } from './common';

export interface LiveStatusResponse {
  hostname: string | null;
  map: string | null;
  humans: number | null;
  bots: number | null;
  max_players: number | null;
  connected: boolean;
  authenticated: boolean;
  partial: boolean;
  complete: boolean;
  observed_at: string | null;
  error: string | null;
}

export interface PlayerRow {
  userid: string;
  name: string;
  steam_account_id: string | null;
  steam_id64: string | null;
}

export interface PlayersResponse {
  /** `null` when the server did not answer the player query. */
  players: PlayerRow[] | null;
  humans: number | null;
  bots: number | null;
  max_players: number | null;
  observed_at: string | null;
  error: string | null;
}

export interface AutocompleteResponse {
  suggestions: string[];
  observed_at: string | null;
  error: string | null;
}

export interface WorkshopFavorite {
  id: number;
  workshop_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface WorkshopFavoritesResponse {
  favorites: WorkshopFavorite[];
}

export interface WorkshopFavoriteResponse {
  favorite: WorkshopFavorite;
}

export interface RconHistoryRow {
  id: number;
  command: string;
  use_count: number;
  last_used_at: string;
}

export interface RconHistoryResponse {
  commands: RconHistoryRow[];
  history_state?: 'available';
}

export function el<T extends HTMLElement>(selector: string): T | null {
  return document.querySelector<T>(selector);
}

export function on(selector: string, event: string, handler: EventListener): void {
  el(selector)?.addEventListener(event, handler);
}

export function setText(id: string, value: string): void {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}

export function setHidden(id: string, hidden: boolean): void {
  const node = document.getElementById(id);
  if (node) node.hidden = hidden;
}

export function setMessage(id: string, message: string | null): void {
  const node = el<HTMLElement>(`#${id}`);
  if (!node) return;
  node.hidden = !message;
  node.textContent = message ?? '';
}

/** The button behind a click, or null for events without one. */
export function buttonOf(event: Event): HTMLButtonElement | null {
  return event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null;
}

/** Name and endpoint of the server this page controls. */
export function serverLabel(): string {
  const name = el('#manage-title')?.textContent?.trim();
  const endpoint = el('#truth-rail-endpoint')?.textContent?.trim();
  return endpoint ? `${name} (${endpoint})` : name || 'this server';
}

/** Asks before an action; the question names the server, the button names the action. */
export function confirmAction(
  question: string,
  button: HTMLButtonElement | null,
  note = ''
): Promise<boolean> {
  const label = button?.textContent?.trim() || 'Confirm';
  return showConfirm([`${question} ${serverLabel()}?`, note].filter(Boolean).join(' '), label);
}
