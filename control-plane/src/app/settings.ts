/** Strict parsing for deployment settings: a malformed value stops startup and names itself. */

/** An open page keeps its session alive by polling, so the sign-in itself expires as well. */
export const LONGEST_SIGN_IN_MS = 30 * 24 * 60 * 60 * 1000;

/** Returns undefined for an unset or empty variable, so callers can apply their default. */
export function positiveIntegerSetting(
  name: string,
  maximum = 2_147_483_647,
  env: NodeJS.ProcessEnv = process.env
): number | undefined {
  const raw = env[name]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || value > maximum) {
    throw new Error(`${name} must be a positive integer no greater than ${maximum}`);
  }
  return value;
}
