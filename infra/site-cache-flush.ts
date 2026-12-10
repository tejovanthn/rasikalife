// infra/site-cache-flush.ts

import { database } from './database';
import { siteCacheEnvironment, siteCachePermissions } from './site-cache';

// The trailing half of the `/*` clear. `invalidateSiteCache` (packages/core/src/site-cache.ts)
// clears at once when the site has been quiet for 5 minutes, and otherwise marks the cache dirty.
// This cron clears once for everything marked. Prod only: a personal stage has no public traffic
// to protect, and nothing there writes the mark.
//
// One read per run when nothing is marked: 8,640 runs a month, inside the Lambda free tier.
if ($app.stage === 'prod') {
  new sst.aws.Cron('SiteCacheFlushCron', {
    schedule: 'rate(5 minutes)',
    job: {
      handler: 'packages/scripts/src/flushSiteCache.handler',
      link: [database],
      memory: '256 MB',
      timeout: '60 seconds',
      permissions: siteCachePermissions,
      environment: {
        DYNAMODB_TABLE: database.name,
        ...siteCacheEnvironment,
      },
    },
  });
}
