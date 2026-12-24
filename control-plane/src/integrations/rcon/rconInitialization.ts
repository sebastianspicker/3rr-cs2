/** Startup discovery and per-server RCON initialization accounting. */
import logger from '../../infrastructure/logging';
import {
  emptyInitSummary,
  errorMessage,
  type RconInitSummary,
  type RconServerStore,
  type ServerInfo,
} from './rconTypes';

interface RconInitializationDependencies {
  store: RconServerStore;
  hasConnection(serverId: string): boolean;
  rememberServer(server: ServerInfo): void;
  /** Resolves to null once connected, otherwise to the reason. */
  connect(serverId: string): Promise<string | null>;
  concurrency: number;
}

type InitResult =
  | { state: 'connected' }
  | { state: 'skipped' }
  | { state: 'failed'; error: RconInitSummary['errors'][number] };

async function initializeServer(
  server: ServerInfo,
  { hasConnection, connect }: Pick<RconInitializationDependencies, 'hasConnection' | 'connect'>
): Promise<InitResult> {
  const serverId = String(server.id);
  if (hasConnection(serverId)) return { state: 'skipped' };

  try {
    const message = await connect(serverId);
    if (message === null) return { state: 'connected' };
    return {
      state: 'failed',
      error: { server_id: serverId, serverIP: server.serverIP, message },
    };
  } catch (error) {
    return {
      state: 'failed',
      error: {
        server_id: serverId,
        serverIP: server.serverIP,
        message: errorMessage(error),
      },
    };
  }
}

function tallyResults(summary: RconInitSummary, results: Array<InitResult | undefined>): void {
  for (const result of results) {
    if (!result) continue;
    if (result.state === 'connected') summary.connected += 1;
    else if (result.state === 'skipped') summary.skipped += 1;
    else {
      summary.failed += 1;
      summary.errors.push(result.error);
    }
  }
}

/** Connect saved servers independently so one failed endpoint never blocks startup. */
export async function initializeRconConnections({
  store,
  hasConnection,
  rememberServer,
  connect,
  concurrency,
}: RconInitializationDependencies): Promise<RconInitSummary> {
  try {
    const servers = store.listRconServers();
    const summary: RconInitSummary = {
      complete: false,
      total: servers.length,
      connected: 0,
      failed: 0,
      skipped: 0,
      errors: [],
    };

    logger.info({ count: servers.length }, '[rcon] Initializing connections');
    // Register the complete startup inventory before any connection can finish.
    for (const server of servers) rememberServer(server);
    const results = new Array<InitResult>(servers.length);
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < servers.length) {
        const index = nextIndex++;
        const server = servers[index];
        if (!server) continue;
        results[index] = await initializeServer(server, { hasConnection, connect });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, servers.length) }, () => worker())
    );
    tallyResults(summary, results);
    summary.complete = true;
    logger.info(
      {
        total: summary.total,
        connected: summary.connected,
        failed: summary.failed,
        skipped: summary.skipped,
      },
      '[rcon] Initialization complete'
    );
    return summary;
  } catch (error) {
    const summary = emptyInitSummary();
    summary.complete = true;
    summary.errors = [{ message: errorMessage(error) }];
    logger.error({ err: error }, 'Error initializing RCON connections');
    return summary;
  }
}
