import { describe, expect, it } from 'vitest';
import { formatSignIn, isUserRole, roleTone } from './users';

describe('users helpers', () => {
  it('accepts only the three roles', () => {
    expect(isUserRole('admin')).toBe(true);
    expect(isUserRole('superuser')).toBe(false);
    expect(isUserRole(null)).toBe(false);
  });

  it('picks a tone per role', () => {
    expect(roleTone('admin')).toBe('destructive');
    expect(roleTone('moderator')).toBe('primary');
    expect(roleTone('editor')).toBe('neutral');
  });

  it('prints sign-in time in India time', () => {
    expect(formatSignIn('2026-12-10T14:45:00Z')).toMatch(/10 Dec 2026.*8:15\s?pm/i);
    expect(formatSignIn('')).toBe('-');
    expect(formatSignIn('not a date')).toBe('-');
    expect(formatSignIn(undefined)).toBe('-');
  });
});
