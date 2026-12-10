// CloudFront Functions JS (runtime 2.0), injected at the top of SST's own
// viewer-request handler, so it stays ES5.1-safe and returns early.
//
// Blocks vulnerability-scanner traffic (WordPress/PHP probes, .env/.git
// dumps, blind POSTs to "/") at the edge, before it reaches the origin —
// none of that needs a Lambda invocation. See console.sst.dev error spam
// from these exact patterns (/.env, malformed-content-type POSTs) across
// prod, 2026-09.
// AI answer crawlers (lower case, matched inside the User-Agent). They stay welcome, since being
// cited matters, but on 2026-12-09 they made about half of the 52k cache misses. robots.txt asks
// them to slow down; a crawler that ignores `Crawl-delay` is answered 429 here, half the time.
// Keep this list in step with AI_BOTS in packages/web/app/lib/robots.ts (a test checks it).
export const AI_CRAWLER_AGENTS = [
  'claudebot',
  'anthropic-ai',
  'gptbot',
  'oai-searchbot',
  'perplexitybot',
  'ccbot',
  'amazonbot',
  'meta-externalagent',
  'applebot',
];
// The share of AI-crawler requests answered 429, and the wait they are told. CloudFront Functions
// keep no state, so this is a dice roll per request, not a per-address limit. A crawler that
// honours Retry-After backs off; one that does not still sees half its requests refused.
export const AI_THROTTLE_PERCENT = 50;
export const AI_RETRY_AFTER_SECONDS = 60;
// Left alone so a crawler can always read the rules and find the pages.
export const AI_THROTTLE_EXEMPT_PATHS = ['/robots.txt', '/llms.txt', '/sitemap'];

export const blockBadBots = `
var uri = event.request.uri.toLowerCase();
var method = event.request.method;

function endsWith(str, suffix) {
  return str.length >= suffix.length && str.substring(str.length - suffix.length) === suffix;
}
function startsWith(str, prefix) {
  return str.substring(0, prefix.length) === prefix;
}

var blockedPrefixes = [
  '/wp-admin', '/wp-content', '/wp-includes', '/wp-login', '/wp-json',
  '/xmlrpc.php', '/phpmyadmin', '/pma', '/administrator', '/.git',
  '/.env', '/.aws', '/.ssh', '/.vscode', '/cgi-bin', '/vendor/',
  '/actuator', '/telescope', '/_profiler', '/geoserver', '/solr',
];

var blocked = endsWith(uri, '.php');
for (var i = 0; !blocked && i < blockedPrefixes.length; i++) {
  if (startsWith(uri, blockedPrefixes[i])) blocked = true;
}
if (!blocked && method === 'POST' && uri === '/') blocked = true;

// SEO-tool and bulk scrapers. They bring no readers, and on 2026-12-09 they made about 6k of
// the 52k cache misses (each miss runs the web Lambda and 2-3 tRPC Lambdas). Search engines
// and the AI answer crawlers are not here: they are slowed by Crawl-delay in robots.txt and,
// below, answered 429 now and then.
// Keep this list in step with SCRAPER_BOTS in packages/web/app/lib/robots.ts.
var uaHeader = event.request.headers['user-agent'];
var ua = uaHeader ? uaHeader.value.toLowerCase() : '';
var blockedAgents = [
  'mj12bot', 'semrushbot', 'ahrefsbot', 'dotbot', 'petalbot', 'blexbot',
  'dataforseobot', 'bytespider', 'baiduspider', 'serpstatbot', 'barkrowler',
];
for (var j = 0; !blocked && j < blockedAgents.length; j++) {
  if (ua.indexOf(blockedAgents[j]) !== -1) blocked = true;
}

if (blocked) {
  return { statusCode: 403, statusDescription: 'Forbidden' };
}

var aiAgents = ${JSON.stringify(AI_CRAWLER_AGENTS)};
var aiExempt = ${JSON.stringify(AI_THROTTLE_EXEMPT_PATHS)};
var isAi = false;
for (var k = 0; !isAi && k < aiAgents.length; k++) {
  if (ua.indexOf(aiAgents[k]) !== -1) isAi = true;
}
for (var m = 0; isAi && m < aiExempt.length; m++) {
  if (startsWith(uri, aiExempt[m])) isAi = false;
}
if (isAi && Math.random() * 100 < ${AI_THROTTLE_PERCENT}) {
  return {
    statusCode: 429,
    statusDescription: 'Too Many Requests',
    headers: {
      'retry-after': { value: '${AI_RETRY_AFTER_SECONDS}' },
      'cache-control': { value: 'no-store' },
    },
  };
}
`;
