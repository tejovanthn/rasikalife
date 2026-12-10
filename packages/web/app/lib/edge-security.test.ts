import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_CRAWLER_AGENTS,
  AI_RETRY_AFTER_SECONDS,
  AI_THROTTLE_PERCENT,
  blockBadBots,
} from '../../../../infra/edge-security';
import { AI_BOTS, SCRAPER_BOTS } from './robots';

type Result = { statusCode: number; headers?: Record<string, { value: string }> } | undefined;

/** Runs the CloudFront viewer-request snippet the way CloudFront does: a body with `event`. */
function run(uri: string, userAgent?: string, method = 'GET'): Result {
  const headers: Record<string, { value: string }> = userAgent
    ? { 'user-agent': { value: userAgent } }
    : {};
  const fn = new Function('event', blockBadBots) as (event: unknown) => Result;
  return fn({ request: { uri, method, headers } });
}

afterEach(() => vi.restoreAllMocks());

describe('edge bot rules', () => {
  it('lets an ordinary browser through', () => {
    expect(run('/carnatic/ragas/x', 'Mozilla/5.0 Chrome/145')).toBeUndefined();
  });

  it('still blocks scanner paths', () => {
    expect(run('/wp-login.php', 'Mozilla/5.0')?.statusCode).toBe(403);
  });

  it('answers 403 to every scraper', () => {
    for (const bot of SCRAPER_BOTS) {
      expect(run('/artists', `Mozilla/5.0 (compatible; ${bot}/1.0)`)?.statusCode).toBe(403);
    }
  });

  it('answers 429 with Retry-After to an AI crawler when the roll falls under the share', () => {
    vi.spyOn(Math, 'random').mockReturnValue((AI_THROTTLE_PERCENT - 1) / 100);
    const res = run('/carnatic/compositions/x', 'Mozilla/5.0 (compatible; ClaudeBot/1.0)');
    expect(res?.statusCode).toBe(429);
    expect(res?.headers?.['retry-after']?.value).toBe(String(AI_RETRY_AFTER_SECONDS));
    expect(res?.headers?.['cache-control']?.value).toBe('no-store');
  });

  it('lets an AI crawler through when the roll falls above the share', () => {
    vi.spyOn(Math, 'random').mockReturnValue(AI_THROTTLE_PERCENT / 100);
    expect(run('/artists', 'Mozilla/5.0 (compatible; GPTBot/1.2)')).toBeUndefined();
  });

  it('never throttles robots.txt, llms.txt or the sitemap', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    for (const path of ['/robots.txt', '/llms.txt', '/sitemap.xml']) {
      expect(run(path, 'ClaudeBot/1.0')).toBeUndefined();
    }
  });

  it('never throttles a browser or a search engine', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(run('/artists', 'Mozilla/5.0 Chrome/145')).toBeUndefined();
    expect(run('/artists', 'Mozilla/5.0 (compatible; Googlebot/2.1)')).toBeUndefined();
  });

  it('copes with a request that has no User-Agent', () => {
    expect(run('/artists')).toBeUndefined();
  });

  it('matches the AI crawlers that robots.txt names', () => {
    expect(AI_CRAWLER_AGENTS).toEqual(AI_BOTS.map(b => b.toLowerCase()));
  });
});
