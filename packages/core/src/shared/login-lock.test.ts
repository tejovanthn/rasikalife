import { describe, expect, it } from 'vitest';
import { LOGIN_LOCK_MS, decideLoginLock } from './login-lock';

const now = 1_000_000_000;
const challenge = '{"state":"s","verifier":"v"}';

describe('decideLoginLock', () => {
  it('locks while a challenge is under 2 minutes old', () => {
    const decision = decideLoginLock({
      challenge,
      timestamp: now - (LOGIN_LOCK_MS - 1),
      restart: false,
      now,
    });
    expect(decision).toEqual({ locked: true, clear: false });
  });

  it('does not lock once the challenge is 2 minutes old', () => {
    const decision = decideLoginLock({
      challenge,
      timestamp: now - LOGIN_LOCK_MS,
      restart: false,
      now,
    });
    expect(decision.locked).toBe(false);
  });

  it('does not lock with no stored challenge, or no timestamp', () => {
    expect(
      decideLoginLock({ challenge: undefined, timestamp: now, restart: false, now }).locked
    ).toBe(false);
    expect(decideLoginLock({ challenge, timestamp: undefined, restart: false, now }).locked).toBe(
      false
    );
  });

  it('restart never locks and clears the stored challenge', () => {
    const decision = decideLoginLock({ challenge, timestamp: now, restart: true, now });
    expect(decision).toEqual({ locked: false, clear: true });
  });
});
