import { flushDeferredSiteClear } from '@rasika/core/site-cache';

/**
 * Every 5 minutes (`SiteCacheFlushCron`). An edit that came in right after another clear did not
 * clear the cache; it marked it dirty. This clears once for all of them, when the window has
 * passed. Most runs find nothing marked and do a single read.
 */
export async function handler(): Promise<void> {
  const cleared = await flushDeferredSiteClear();
  if (cleared) console.log('[site-cache] Flushed held-back edits');
}
