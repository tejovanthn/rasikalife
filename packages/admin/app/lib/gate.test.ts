import { describe, expect, it } from 'vitest';
import { isAdminRole, isModeratorRole } from './gate';

describe('role gates', () => {
  it('lets moderators and admins into the app', () => {
    expect(isModeratorRole('moderator')).toBe(true);
    expect(isModeratorRole('admin')).toBe(true);
    expect(isModeratorRole('editor')).toBe(false);
    expect(isModeratorRole(null)).toBe(false);
  });

  it('keeps users and bulk data to admins', () => {
    expect(isAdminRole('admin')).toBe(true);
    expect(isAdminRole('moderator')).toBe(false);
    expect(isAdminRole('editor')).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
  });
});
