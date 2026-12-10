import { describe, expect, it, vi } from 'vitest';
import {
  maskWhatsapp,
  pageAdminUsers,
  recordAdminUserView,
  toAdminDetail,
  toAdminListRow,
  withoutSecrets,
} from './admin-view';

describe('maskWhatsapp', () => {
  it('shows only the last four digits', () => {
    expect(maskWhatsapp('9845012345')).toBe('+91 ••••• •2345');
  });
  it('is null for no number, and fully dotted for an odd one', () => {
    expect(maskWhatsapp(undefined)).toBeNull();
    expect(maskWhatsapp('')).toBeNull();
    expect(maskWhatsapp('123')).toBe('+91 ••••• ••••');
  });
});

describe('user shapes', () => {
  const user = {
    id: 'u',
    name: 'A',
    email: 'a@x.com',
    role: 'editor',
    unsubscribeToken: 'T',
    whatsappNumber: '9845012345',
  } as never;

  it('withoutSecrets removes the token and keeps the rest', () => {
    const out = withoutSecrets({ id: 'u', unsubscribeToken: 'T', name: 'A' });
    expect(out).toEqual({ id: 'u', name: 'A' });
  });

  it('the list row has no number and no token; the detail has the number only', () => {
    expect(JSON.stringify(toAdminListRow(user))).not.toMatch(/9845012345|"T"/);
    expect(toAdminDetail(user).whatsappNumber).toBe('9845012345');
    expect(toAdminDetail(user)).not.toHaveProperty('unsubscribeToken');
  });
});

describe('recordAdminUserView', () => {
  it('writes the audit row with a list diff, which the entity requires', async () => {
    const createChangeHistory = vi.fn().mockResolvedValue({});
    vi.doMock('../change-history/service', () => ({ createChangeHistory }));

    await recordAdminUserView('admin1', 'u2');

    expect(createChangeHistory).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'admin1', entityId: 'u2', action: 'view', diff: [] })
    );
    vi.doUnmock('../change-history/service');
  });
});

describe('pageAdminUsers', () => {
  const mk = (i: number, extra: Record<string, unknown> = {}) =>
    ({
      id: `u${i}`,
      name: `User ${String(i).padStart(3, '0')}`,
      email: `user${i}@x.com`,
      role: 'editor',
      ...extra,
    }) as never;
  const users = Array.from({ length: 120 }, (_, i) => mk(i));

  it('cuts 120 users into pages of 50 and clamps a page past the end', () => {
    const p1 = pageAdminUsers(users);
    expect(p1.rows).toHaveLength(50);
    expect(p1.total).toBe(120);
    expect(p1.pageCount).toBe(3);
    expect(pageAdminUsers(users, { page: 3 }).rows).toHaveLength(20);
    expect(pageAdminUsers(users, { page: 99 }).page).toBe(3);
  });

  it('filters by name or email, ignoring case', () => {
    expect(pageAdminUsers(users, { q: 'USER 007' }).rows.map(r => r.id)).toEqual(['u7']);
    expect(pageAdminUsers(users, { q: 'user12@' }).total).toBe(1);
  });

  it('puts the newest sign-in first and never-signed-in last', () => {
    const rows = pageAdminUsers([
      mk(1),
      mk(2, { lastSignedInAt: '2026-12-01T00:00:00Z' }),
      mk(3, { lastSignedInAt: '2026-12-09T00:00:00Z' }),
    ]).rows;
    expect(rows.map(r => r.id)).toEqual(['u3', 'u2', 'u1']);
  });

  it('keeps the list row shape: masked number, no secrets', () => {
    const [row] = pageAdminUsers([
      mk(1, { whatsappNumber: '9845012345', unsubscribeToken: 'T' }),
    ]).rows;
    expect(row?.whatsappMasked).toBe('+91 ••••• •2345');
    expect(JSON.stringify(row)).not.toContain('"T"');
  });
});
