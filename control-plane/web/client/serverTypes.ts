/** Browser data contracts for the server inventory feature. */
export interface ServerListItem {
  id: string | number;
  hostname: string;
  serverIP: string;
  serverPort: string | number;
  status: 'connected' | 'disconnected' | 'unknown' | 'error';
  observed_at?: string | null;
  status_source?: 'not_observed' | 'rcon_connection' | 'rcon_hostname';
  timed_out?: boolean;
  error?: string | null;
  map?: string | null;
  humans?: number | null;
  bots?: number | null;
  max_players?: number | null;
  /** Set in the browser while the first observation is on its way. */
  checking?: boolean;
}
