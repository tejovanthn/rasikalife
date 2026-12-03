/**
 * The sign-in lock.
 *
 * Two overlapping PKCE flows fail with `invalid_grant`, so `/auth/login` refuses to start a second
 * flow while a first one is under 2 minutes old. This is that decision, with no session or
 * request in it, so all four apps share it and it can be tested alone.
 * See docs/troubleshooting/auth-invalid-grant.md.
 */
export const LOGIN_LOCK_MS = 120_000;

export type LoginLockDecision = {
  /** Show the "sign-in already in progress" page and do not start a flow. */
  locked: boolean;
  /** Drop the stored challenge before starting a new flow (an explicit restart). */
  clear: boolean;
};

export function decideLoginLock(input: {
  challenge: unknown;
  timestamp: unknown;
  restart: boolean;
  now: number;
}): LoginLockDecision {
  if (input.restart) return { locked: false, clear: true };
  const live =
    Boolean(input.challenge) &&
    typeof input.timestamp === 'number' &&
    input.now - input.timestamp < LOGIN_LOCK_MS;
  return { locked: live, clear: false };
}
