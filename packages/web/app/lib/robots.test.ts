import { describe, expect, it } from 'vitest';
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
});
