/**
 * Crawlers that bring no readers. The edge also returns 403 to these (`blockBadBots` in
 * infra/edge-security.ts); this line is for the ones that read robots.txt first.
 */
export const SCRAPER_BOTS = [
  'MJ12bot',
  'SemrushBot',
  'AhrefsBot',
  'DotBot',
  'PetalBot',
  'BLEXBot',
  'DataForSeoBot',
  'Bytespider',
  'Baiduspider',
  'serpstatbot',
  'Barkrowler',
];

/**
 * AI answer crawlers. We keep them, since being cited matters, but slow them. On 2026-12-09 they
 * made about half of all cache misses, one address alone 7.7k. The catalogue is ~15k pages, so a
 * 10 second gap still covers it in under two days. `Crawl-delay` is not part of the robots
 * standard; the crawlers that honour it (ClaudeBot, Bing and others) will slow down.
 */
export const AI_BOTS = [
  'ClaudeBot',
  'anthropic-ai',
  'GPTBot',
  'OAI-SearchBot',
  'PerplexityBot',
  'CCBot',
  'Amazonbot',
  'meta-externalagent',
  'Applebot',
];
export const AI_CRAWL_DELAY_SECONDS = 10;

const PRIVATE_PATHS = [
  'Disallow: /auth/',
  'Disallow: /moderator/',
  'Disallow: /my-edits',
  'Disallow: /api/',
  'Disallow: /events/new$',
  'Disallow: /events/new/',
  'Disallow: /*edit$',
];

/** A crawler follows only its own group, so each AI group repeats the private paths. */
export function buildRobotsTxt(): string {
  const everyone = [
    'User-agent: *',
    'Allow: /',
    '',
    '# Disallow private/utility pages',
    ...PRIVATE_PATHS,
  ];
  const scrapers = [...SCRAPER_BOTS.map(bot => `User-agent: ${bot}`), 'Disallow: /'];
  const ai = [
    ...AI_BOTS.map(bot => `User-agent: ${bot}`),
    `Crawl-delay: ${AI_CRAWL_DELAY_SECONDS}`,
    'Allow: /',
    ...PRIVATE_PATHS,
  ];
  return [
    everyone.join('\n'),
    '# Sitemaps\nSitemap: https://rasika.life/sitemap.xml',
    `# SEO and bulk scrapers\n${scrapers.join('\n')}`,
    `# AI crawlers: welcome, slowly\n${ai.join('\n')}`,
  ].join('\n\n');
}
