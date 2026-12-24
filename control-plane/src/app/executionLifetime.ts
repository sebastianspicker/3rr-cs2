/** Gives each request an id, and carries one deadline through an HTTP action. */
import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import { executionContext } from '../shared/executionContext';
import type { RconManager } from '../integrations/rcon';

/** Runs first, so rejections and their log lines carry the id as well. */
export const requestIdentity: RequestHandler = (_req, res, next) => {
  const requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);
  executionContext.run({ requestId }, next);
};

/** Starts the deadline after the body was read, so a slow upload does not use it up. */
export function executionLifetime(rcon: RconManager): RequestHandler {
  return (req, res, next) => {
    const controller = new AbortController();
    const abandon = () => controller.abort();
    const close = () => {
      if (!res.writableFinished) abandon();
      req.off('aborted', abandon);
    };
    req.once('aborted', abandon);
    res.once('close', close);
    executionContext.run(
      {
        ...executionContext.getStore(),
        deadlineAt: Date.now() + (rcon.totalDeadlineMs ?? 12_000),
        signal: controller.signal,
      },
      next
    );
  };
}
