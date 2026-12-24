/** Rules for every new password, wherever it is set. */

/** Completes "Password ..." when the password is refused, otherwise null. */
export function passwordProblem(password: string): string | null {
  if (password.length < 12) return 'must be at least 12 characters';
  // bcrypt reads 72 bytes; anything after that would be ignored without notice.
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return 'must be at most 72 bytes (letters outside a-z count as two or more)';
  }
  return null;
}
