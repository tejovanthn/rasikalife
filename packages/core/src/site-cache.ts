import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAME, dynamoClient } from './db/client';

/**
 * Clears rasika.life's CloudFront cache after a write that changes a public page.
 *
 * Signed-out pages are cached for a week (`DEFAULT_PUBLIC_CACHE_CONTROL` in
 * packages/web/app/lib/page-cache.ts), so a write has to clear them itself or readers see the old
 * page until it expires. It clears `/*`, not the changed page's own URL: one composition shows up
 * on its raga's, its composer's and every list page, and mapping each write to all of those would
 * be easy to get wrong. A `/*` invalidation counts as one path, and the first 1,000 paths a month
 * are free.
 *
 * The distribution id is read from SSM because the site links tRPC, so tRPC cannot take the
 * site's id as a deploy-time input without a cycle (`infra/site.ts` writes the parameter).
 *
 * Never throws: a write that landed must not fail because the cache could not be cleared. The
 * week-long TTL is the backstop. Clears are spaced by `SITE_CLEAR_WINDOW_MS`; see below.
 */

export const siteDistributionParam = (stage: string) => `/rasika/${stage}/web-distribution-id`;

const cloudfront = new CloudFrontClient({});
const ssm = new SSMClient({});
let distributionId: Promise<string | undefined> | undefined;

function paramName(): string | undefined {
  if (process.env.SITE_DISTRIBUTION_PARAM) return process.env.SITE_DISTRIBUTION_PARAM;
  // `sst shell` (the CLI scripts) sets this; Lambdas get SITE_DISTRIBUTION_PARAM from infra.
  try {
    const app = JSON.parse(process.env.SST_RESOURCE_App ?? '{}') as { stage?: string };
    return app.stage ? siteDistributionParam(app.stage) : undefined;
  } catch {
    return undefined;
  }
}

async function loadDistributionId(): Promise<string | undefined> {
  const name = paramName();
  if (!name) return undefined;
  const { Parameter } = await ssm.send(new GetParameterCommand({ Name: name }));
  return Parameter?.Value;
}

async function clearEverything(reason: string): Promise<boolean> {
  try {
    distributionId ??= loadDistributionId();
    const id = await distributionId;
    if (!id) {
      console.warn(`[site-cache] No distribution id; not clearing (${reason})`);
      return false;
    }
    await cloudfront.send(
      new CreateInvalidationCommand({
        DistributionId: id,
        InvalidationBatch: {
          CallerReference: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          Paths: { Quantity: 1, Items: ['/*'] },
        },
      })
    );
    console.log(`[site-cache] Cleared /* (${reason})`);
    return true;
  } catch (error) {
    // Forget a failed lookup so the next write tries again.
    distributionId = undefined;
    console.error(`[site-cache] Failed to clear (${reason})`, error);
    return false;
  }
}

/**
 * How close together two `/*` clears may be. An edit that lands inside the window does not clear
 * at once: it marks the cache dirty, and `flushDeferredSiteClear` (every 5 minutes, from
 * `SiteCacheFlushCron`) clears once for all of them. So a public edit shows on the site at once
 * when the site has been quiet, and at most about ten minutes later (a window plus a cron tick)
 * during a run of edits. Before this, an editing session cleared the whole cache 15 to 50 times
 * a day (Dec 2026), and each clear made crawlers re-render pages that were still fresh.
 */
export const SITE_CLEAR_WINDOW_MS = 5 * 60 * 1000;

// One item holds the state for every Lambda: `lastClearedAt` (epoch ms) and, when an edit was
// held back, `dirtyAt`. A conditional update keeps the window true across instances.
const STATE_KEY = { pk: 'SITECACHE#all', sk: 'STATE' };

/**
 * Changes each time a public edit clears the cache or is held back for the next flush. Something
 * kept in memory that feeds a cached page puts this in its key. Without it, the first render after
 * a clear could use the old value, and CloudFront would then keep that page for days.
 * `undefined` when the marker cannot be read: keep nothing then.
 */
export async function siteClearVersion(): Promise<string | undefined> {
  try {
    const { Item } = await dynamoClient.send(
      new GetCommand({ TableName: TABLE_NAME, Key: STATE_KEY, ConsistentRead: true })
    );
    return `${Item?.lastClearedAt ?? 0}:${Item?.dirtyAt ?? 0}`;
  } catch (error) {
    console.error('[site-cache] could not read the clear marker', error);
    return undefined;
  }
}

function isConditionFailure(error: unknown): boolean {
  return (error as { name?: string }).name === 'ConditionalCheckFailedException';
}

/** True when this call may clear now. Fails open: a broken marker must not hide an edit. */
async function claimClear(nowMs: number): Promise<boolean> {
  try {
    await dynamoClient.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: STATE_KEY,
        UpdateExpression: 'SET lastClearedAt = :now REMOVE dirtyAt',
        ConditionExpression: 'attribute_not_exists(lastClearedAt) OR lastClearedAt <= :cutoff',
        ExpressionAttributeValues: { ':now': nowMs, ':cutoff': nowMs - SITE_CLEAR_WINDOW_MS },
      })
    );
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    console.error('[site-cache] state write failed, clearing anyway', error);
    return true;
  }
}

/** Notes that an edit is waiting for the next flush. Keeps the first time it was held back. */
async function markDirty(nowMs: number): Promise<void> {
  try {
    await dynamoClient.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: STATE_KEY,
        UpdateExpression: 'SET dirtyAt = if_not_exists(dirtyAt, :now)',
        ExpressionAttributeValues: { ':now': nowMs },
      })
    );
  } catch (error) {
    // The week-long TTL is the backstop, as it always was.
    console.error('[site-cache] could not mark the cache dirty', error);
  }
}

/** Takes the window for a forced clear, and drops any held-back mark: this clear covers it. */
async function stampClear(nowMs: number): Promise<void> {
  try {
    await dynamoClient.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: STATE_KEY,
        UpdateExpression: 'SET lastClearedAt = :now REMOVE dirtyAt',
        ExpressionAttributeValues: { ':now': nowMs },
      })
    );
  } catch (error) {
    console.error('[site-cache] could not stamp a forced clear', error);
  }
}

/**
 * Clears the whole site cache, or holds the clear back when one ran in the last window (see
 * `SITE_CLEAR_WINDOW_MS`). `force` clears now whatever the window says: for a person at the
 * CLI who expects to see the result. Never throws.
 */
export async function invalidateSiteCache(
  reason: string,
  options: { force?: boolean; now?: Date } = {}
): Promise<void> {
  const nowMs = (options.now ?? new Date()).getTime();
  if (options.force) {
    await stampClear(nowMs);
  } else if (!(await claimClear(nowMs))) {
    await markDirty(nowMs);
    console.log(`[site-cache] Held back /* until the next flush (${reason})`);
    return;
  }
  // A clear that failed after it took the window must not be forgotten.
  if (!(await clearEverything(reason))) await markDirty(nowMs);
}

/**
 * The trailing clear. Runs every 5 minutes: if an edit was held back and the window has passed,
 * clears once and removes the mark. Returns whether it cleared. Never throws.
 */
export async function flushDeferredSiteClear(options: { now?: Date } = {}): Promise<boolean> {
  const nowMs = (options.now ?? new Date()).getTime();
  try {
    const { Item } = await dynamoClient.send(
      new GetCommand({ TableName: TABLE_NAME, Key: STATE_KEY })
    );
    if (!Item?.dirtyAt) return false;
    try {
      await dynamoClient.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: STATE_KEY,
          UpdateExpression: 'SET lastClearedAt = :now REMOVE dirtyAt',
          ConditionExpression:
            'attribute_exists(dirtyAt) AND (attribute_not_exists(lastClearedAt) OR lastClearedAt <= :cutoff)',
          ExpressionAttributeValues: { ':now': nowMs, ':cutoff': nowMs - SITE_CLEAR_WINDOW_MS },
        })
      );
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
    if (await clearEverything('held-back edits')) return true;
    await markDirty(nowMs);
    return false;
  } catch (error) {
    console.error('[site-cache] flush failed', error);
    return false;
  }
}

/**
 * Clears only the given paths (CloudFront wildcards allowed at the end of a path, like
 * `/venues/hall-123*`). For a write that changes one page and nothing else, where `/*` would be
 * far too much. Never throws, like `invalidateSiteCache`; the week-long TTL is the backstop.
 */
export async function invalidateSitePaths(paths: string[], reason: string): Promise<void> {
  if (paths.length === 0) return;
  try {
    distributionId ??= loadDistributionId();
    const id = await distributionId;
    if (!id) {
      console.warn(`[site-cache] No distribution id; not clearing paths (${reason})`);
      return;
    }
    await cloudfront.send(
      new CreateInvalidationCommand({
        DistributionId: id,
        InvalidationBatch: {
          CallerReference: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          Paths: { Quantity: paths.length, Items: paths },
        },
      })
    );
    console.log(`[site-cache] Cleared ${paths.join(', ')} (${reason})`);
  } catch (error) {
    distributionId = undefined;
    console.error(`[site-cache] Failed to clear paths (${reason})`, error);
  }
}
