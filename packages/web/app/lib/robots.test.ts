import { parseRobots, robotsAllows } from '@rasika/core/domain/event/crawl-robots';
import { describe, expect, it } from 'vitest';
import { type ListingScope, type ListingState, listingHref } from './event-filters';
import { AI_BOTS, SCRAPER_BOTS, buildRobotsTxt } from './robots';

describe('buildRobotsTxt', () => {
  const txt = buildRobotsTxt();

  it('keeps the rules for everyone and the sitemap', () => {
    expect(txt).toContain('User-agent: *\nAllow: /');
    expect(txt).toContain('Sitemap: https://rasika.life/sitemap.xml');
  });

  it('shuts out every scraper', () => {
    for (const bot of SCRAPER_BOTS) expect(txt).toContain(`User-agent: ${bot}\n`);
    expect(txt).toMatch(/User-agent: Barkrowler\nDisallow: \/\n/);
  });

  it('slows the AI crawlers and repeats the private paths in their group', () => {
    const group = txt.slice(txt.indexOf('User-agent: ClaudeBot'));
    for (const bot of AI_BOTS) expect(group).toContain(`User-agent: ${bot}`);
    expect(group).toContain('Crawl-delay: 10');
    expect(group).toContain('Disallow: /auth/');
  });

  // ShapBot has no group of its own, so it reads the `*` rules; ClaudeBot reads the AI group.
  describe.each(['ShapBot', 'Googlebot', 'ClaudeBot'])('event listings for %s', agent => {
    const rules = parseRobots(txt, agent);
    const scopes: ListingScope[] = [{ kind: 'all' }, { kind: 'city', slug: 'chennai' }];

    it('closes every filter link', () => {
      const filters: ListingState[] = [
        { when: '2026-12' },
        { when: '2026-12-31' },
        { free: true },
        { sort: 'near' },
        { view: 'whatsapp', cast: false, links: false },
        { cal: '2027-01' },
        { when: 'week', free: true },
        { when: '2026-12', free: true, sort: 'near', view: 'whatsapp', cal: '2027-01' },
      ];
      for (const scope of scopes) {
        for (const state of filters) {
          const href = listingHref(scope, state);
          expect(robotsAllows(rules, href), href).toBe(false);
        }
      }
    });

    it('keeps the plain pages, shared links and old city links open', () => {
      const open = [
        ...scopes.flatMap(scope =>
          [null, 'today', 'weekend', 'week'].map(when => listingHref(scope, { when }))
        ),
        '/events/some-concert-3NFIYDzqhkZzOToCxluJVirZ1fq',
        '/events/tags/margazhi',
        '/events/chennai?utm_source=whatsapp&utm_medium=social',
        '/events?city=Bengaluru',
      ];
      for (const path of open) expect(robotsAllows(rules, path), path).toBe(true);
    });
  });
});
