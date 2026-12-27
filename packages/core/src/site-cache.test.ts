import { beforeEach, describe, expect, it, vi } from 'vitest';

type Input = Record<string, unknown>;

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  UpdateCommand: class {
    constructor(public input: Input) {}
  },
  GetCommand: class {
    constructor(public input: Input) {}
  },
}));
vi.mock('./db/client', () => ({ TABLE_NAME: 'T', dynamoClient: { send: vi.fn() } }));
vi.mock('@aws-sdk/client-cloudfront', () => ({
  CloudFrontClient: class {
    send = cloudfrontSend;
  },
  CreateInvalidationCommand: class {
    constructor(public input: Input) {}
  },
}));
vi.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: class {
    send = vi.fn().mockResolvedValue({ Parameter: { Value: 'DIST1' } });
  },
  GetParameterCommand: class {
    constructor(public input: Input) {}
  },
}));
const cloudfrontSend = vi.hoisted(() => vi.fn());

import { dynamoClient } from './db/client';
import {
  SITE_CLEAR_WINDOW_MS,
  flushDeferredSiteClear,
  invalidateSiteCache,
  siteClearVersion,
} from './site-cache';

const ddb = vi.mocked(dynamoClient.send) as unknown as ReturnType<typeof vi.fn>;
const NOW = new Date('2026-12-10T12:00:00Z');
const conditionFailure = Object.assign(new Error('no'), {
  name: 'ConditionalCheckFailedException',
});

/** The UpdateExpression of each DynamoDB call, in order. */
const updates = () =>
  ddb.mock.calls.map(([c]) => (c.input as { UpdateExpression?: string }).UpdateExpression);

beforeEach(() => {
  ddb.mockReset();
  cloudfrontSend.mockReset().mockResolvedValue({});
  process.env.SITE_DISTRIBUTION_PARAM = '/rasika/test/web-distribution-id';
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('invalidateSiteCache', () => {
  it('clears at once when no clear ran in the window', async () => {
    ddb.mockResolvedValue({});
    await invalidateSiteCache('edit', { now: NOW });
    expect(cloudfrontSend).toHaveBeenCalledTimes(1);
    const claim = ddb.mock.calls[0]?.[0].input;
    expect(claim.ConditionExpression).toContain('lastClearedAt <= :cutoff');
    expect(claim.ExpressionAttributeValues[':cutoff']).toBe(NOW.getTime() - SITE_CLEAR_WINDOW_MS);
  });

  it('holds back a clear inside the window and marks the cache dirty', async () => {
    ddb.mockRejectedValueOnce(conditionFailure).mockResolvedValueOnce({});
    await invalidateSiteCache('edit', { now: NOW });
    expect(cloudfrontSend).not.toHaveBeenCalled();
    expect(updates()[1]).toContain('if_not_exists(dirtyAt');
  });

  it('clears anyway when the state cannot be written', async () => {
    ddb.mockRejectedValue(new Error('throttled'));
    await invalidateSiteCache('edit', { now: NOW });
    expect(cloudfrontSend).toHaveBeenCalledTimes(1);
  });

  it('force clears whatever the window says and drops the mark', async () => {
    ddb.mockResolvedValue({});
    await invalidateSiteCache('cli', { force: true, now: NOW });
    expect(cloudfrontSend).toHaveBeenCalledTimes(1);
    expect(ddb.mock.calls[0]?.[0].input.ConditionExpression).toBeUndefined();
    expect(updates()[0]).toContain('REMOVE dirtyAt');
  });

  it('marks the cache dirty when a clear that took the window then fails', async () => {
    ddb.mockResolvedValue({});
    cloudfrontSend.mockRejectedValueOnce(new Error('boom'));
    await invalidateSiteCache('edit', { now: NOW });
    expect(updates().at(-1)).toContain('if_not_exists(dirtyAt');
  });
});

describe('flushDeferredSiteClear', () => {
  it('does nothing when no edit was held back', async () => {
    ddb.mockResolvedValueOnce({ Item: { lastClearedAt: 1 } });
    expect(await flushDeferredSiteClear({ now: NOW })).toBe(false);
    expect(ddb).toHaveBeenCalledTimes(1);
    expect(cloudfrontSend).not.toHaveBeenCalled();
  });

  it('clears once and removes the mark when the window has passed', async () => {
    ddb.mockResolvedValueOnce({ Item: { dirtyAt: 5 } }).mockResolvedValueOnce({});
    expect(await flushDeferredSiteClear({ now: NOW })).toBe(true);
    expect(cloudfrontSend).toHaveBeenCalledTimes(1);
    const claim = ddb.mock.calls[1]?.[0].input;
    expect(claim.UpdateExpression).toContain('REMOVE dirtyAt');
    expect(claim.ConditionExpression).toContain('attribute_exists(dirtyAt)');
  });

  it('waits when the window has not passed', async () => {
    ddb.mockResolvedValueOnce({ Item: { dirtyAt: 5 } }).mockRejectedValueOnce(conditionFailure);
    expect(await flushDeferredSiteClear({ now: NOW })).toBe(false);
    expect(cloudfrontSend).not.toHaveBeenCalled();
  });

  it('keeps the mark when the clear fails', async () => {
    ddb.mockResolvedValue({ Item: { dirtyAt: 5 } });
    cloudfrontSend.mockRejectedValueOnce(new Error('boom'));
    expect(await flushDeferredSiteClear({ now: NOW })).toBe(false);
    expect(updates().at(-1)).toContain('if_not_exists(dirtyAt');
  });
});

describe('siteClearVersion', () => {
  it('changes when the cache is cleared and when an edit is held back', async () => {
    const versions: Array<string | undefined> = [];
    for (const Item of [undefined, { lastClearedAt: 1 }, { lastClearedAt: 1, dirtyAt: 2 }]) {
      ddb.mockResolvedValueOnce({ Item });
      versions.push(await siteClearVersion());
    }
    expect(new Set(versions).size).toBe(3);
  });

  it('is undefined when the marker cannot be read', async () => {
    ddb.mockRejectedValueOnce(new Error('down'));
    expect(await siteClearVersion()).toBeUndefined();
  });
});
