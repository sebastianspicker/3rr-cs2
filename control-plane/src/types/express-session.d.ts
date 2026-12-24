/** Extends session state with the authenticated user and per-session CSRF token. */
import 'express-session';

declare module 'express-session' {
  interface SessionData {
    user?: { id: number; username: string; is_admin?: number; credential?: string };
    csrfToken?: string;
    /** Start of the session in milliseconds; activity does not move it. */
    signedInAt?: number;
  }
}
