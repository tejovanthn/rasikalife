import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@rasika/core/site-cache', () => ({ invalidateSiteCache: vi.fn() }));

import { invalidateSiteCache } from '@rasika/core/site-cache';
import { changesPublicPage, clearSiteCacheAfterMutation } from './site-cache';

describe('changesPublicPage', () => {
  it('is true for a successful mutation on a public router', () => {
    expect(changesPublicPage('mutation', 'composition.update', true)).toBe(true);
    // The event page shows the RSVP count.
    expect(changesPublicPage('mutation', 'rsvp.toggle', true)).toBe(true);
  });

  it('is false for queries and failed mutations', () => {
    expect(changesPublicPage('query', 'composition.get', true)).toBe(false);
    expect(changesPublicPage('mutation', 'composition.update', false)).toBe(false);
  });

  it('is false for routers that never change a rasika.life page', () => {
    expect(changesPublicPage('mutation', 'classes.markAttended', true)).toBe(false);
    expect(changesPublicPage('mutation', 'concertLog.upsert', true)).toBe(false);
    expect(changesPublicPage('mutation', 'user.updatePreferences', true)).toBe(false);
    expect(changesPublicPage('mutation', 'shortLink.ensure', true)).toBe(false);
    // The QR panel is moderator-only, and the scan page is no-store.
    expect(changesPublicPage('mutation', 'qr.assign', true)).toBe(false);
    expect(changesPublicPage('mutation', 'qr.retire', true)).toBe(false);
    expect(changesPublicPage('mutation', 'space.create', true)).toBe(false);
  });

  it('never clears for a follow, so a QR burst cannot purge the CDN per follower', () => {
    expect(changesPublicPage('mutation', 'follow.toggle', true)).toBe(false);
    expect(changesPublicPage('mutation', 'follow.bulkSet', true)).toBe(false);
    expect(changesPublicPage('mutation', 'follow.setShare', true)).toBe(false);
  });
});

describe('poster uploads', () => {
  it('clear nothing, since they only make drafts', () => {
    for (const path of [
      'event.getUploadUrl',
      'event.startPosterExtraction',
      'event.extractFromInstagramUrl',
      'event.reExtractDraft',
    ]) {
      expect(changesPublicPage('mutation', path, true)).toBe(false);
    }
  });

  it('still clear when the concert is submitted or approved', () => {
    // Submitting can create a venue, organiser or artist, which has a public page at once.
    expect(changesPublicPage('mutation', 'event.submitVerified', true)).toBe(true);
    expect(changesPublicPage('mutation', 'event.approveEvent', true)).toBe(true);
  });
});

describe('the Team tab', () => {
  it('changes no public page, so an owner inviting a viewer clears nothing', () => {
    expect(changesPublicPage('mutation', 'partner.inviteViewer', true)).toBe(false);
    expect(changesPublicPage('mutation', 'partner.revokeViewer', true)).toBe(false);
    expect(changesPublicPage('mutation', 'partner.withdrawInvite', true)).toBe(false);
    // A profile save still does.
    expect(changesPublicPage('mutation', 'partner.updateProfile', true)).toBe(true);
  });
});

describe('clearSiteCacheAfterMutation', () => {
  beforeEach(() => vi.mocked(invalidateSiteCache).mockClear());

  it('clears after the write, and returns the write result', async () => {
    const order: string[] = [];
    vi.mocked(invalidateSiteCache).mockImplementation(async () => {
      order.push('clear');
    });
    const result = await clearSiteCacheAfterMutation({
      type: 'mutation',
      path: 'raga.update',
      next: async () => {
        order.push('write');
        return { ok: true as const, data: 1 };
      },
    });

    expect(order).toEqual(['write', 'clear']);
    expect(result).toEqual({ ok: true, data: 1 });
    expect(invalidateSiteCache).toHaveBeenCalledWith('tRPC raga.update');
  });

  it('does not clear when the mutation failed', async () => {
    await clearSiteCacheAfterMutation({
      type: 'mutation',
      path: 'raga.update',
      next: async () => ({ ok: false as const }),
    });
    expect(invalidateSiteCache).not.toHaveBeenCalled();
  });
});
