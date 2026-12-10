import { describe, expect, it } from 'vitest';
import { legacyAdminRedirect, legacyAdminTarget } from './legacy-admin-redirect';

describe('legacyAdminTarget', () => {
  it('drops the /admin prefix and moves to the admin origin', () => {
    expect(legacyAdminTarget('https://rasika.life/admin/users')).toBe(
      'https://admin.rasika.life/users'
    );
    expect(legacyAdminTarget('https://rasika.life/admin/users/abc123')).toBe(
      'https://admin.rasika.life/users/abc123'
    );
    expect(legacyAdminTarget('https://rasika.life/admin/data/raga/export')).toBe(
      'https://admin.rasika.life/data/raga/export'
    );
  });

  it('follows the stage host and keeps the query', () => {
    expect(legacyAdminTarget('https://dev.rasika.life/admin/data?x=1')).toBe(
      'https://admin.dev.rasika.life/data?x=1'
    );
  });

  it('sends the bare /admin to the admin home', () => {
    expect(legacyAdminTarget('https://rasika.life/admin')).toBe('https://admin.rasika.life/');
    expect(legacyAdminTarget('https://rasika.life/admin/')).toBe('https://admin.rasika.life/');
  });

  it('does not strip a path that only starts with the letters admin', () => {
    expect(legacyAdminTarget('https://rasika.life/administrators')).toBe(
      'https://admin.rasika.life/administrators'
    );
  });

  it('answers a 301 that no cache keeps', () => {
    const res = legacyAdminRedirect(new Request('https://rasika.life/admin/users'));
    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe('https://admin.rasika.life/users');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
