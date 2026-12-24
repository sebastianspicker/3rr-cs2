/** Central structured logger so runtime diagnostics share one policy. */
import pino from 'pino';
import { executionContext } from '../shared/executionContext';

/** Request correlation fields added to every log line written during a request. */
export function logContextFields(): { request_id?: string; server_id?: string } {
  const store = executionContext.getStore();
  if (!store?.requestId) return {};
  return store.serverId
    ? { request_id: store.requestId, server_id: store.serverId }
    : { request_id: store.requestId };
}

const requestedLevel = process.env.LOG_LEVEL?.trim().toLowerCase() || 'info';
const levelIsKnown = requestedLevel === 'silent' || requestedLevel in pino.levels.values;

const logger = pino({
  level: levelIsKnown ? requestedLevel : 'info',
  mixin: logContextFields,
  // Without a serializer an Error under these names is written as {}.
  serializers: { error: pino.stdSerializers.err, reason: pino.stdSerializers.err },
  // Request bodies carry passwords, and URL errors carry their input (REDIS_URL holds the
  // Redis password); never let an error object or field write them out.
  redact: {
    paths: [
      'err.body',
      'err.input',
      'err.cause.body',
      'err.cause.input',
      'error.body',
      'error.input',
      'error.cause.body',
      'error.cause.input',
      'reason.body',
      'reason.input',
      'reason.cause.body',
      'reason.cause.input',
      '*.body',
      'body',
      'password',
      'rcon_password',
      'rconPassword',
      'currentPassword',
      'newPassword',
      '*.password',
      '*.rcon_password',
      '*.rconPassword',
      '*.*.password',
      '*.*.rcon_password',
      '*.*.rconPassword',
    ],
    censor: '[redacted]',
  },
});

if (!levelIsKnown) {
  logger.warn({ LOG_LEVEL: requestedLevel }, '[log] unknown LOG_LEVEL; using info');
}

export default logger;
