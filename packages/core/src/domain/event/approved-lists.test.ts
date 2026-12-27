import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  listEventsByArtForm,
  listEventsByFestival,
  listEventsByOrganiser,
  listEventsByVenue,
} from '.';
import { EventEntity } from './entity';

/**
 * These run the real entity over a small in-memory index, because the point is what DynamoDB
 * does: it applies `Limit` first and the filter after.
 */
type Row = { id: string; status: string; deletedAt?: string };
let rows: Row[] = [];
let reads: number[] = [];

const stored = (row: Row, i: number) => {
  const { Item } = EventEntity.create({
    title: row.id,
    createdBy: 'u1',
    festivalId: 'f1',
    venueId: 'v1',
    organiserId: 'o1',
    artForm: 'carnatic',
    startDateTime: `2099-01-${String(i + 1).padStart(2, '0')}T18:00:00Z`,
    ...row,
  } as never).params() as { Item: Record<string, unknown> };
  return Item;
};

beforeEach(() => {
  reads = [];
  const query = vi.fn((input: Record<string, any>) => ({
    promise: async () => {
      reads.push(input.Limit);
      const sk = input.IndexName ? `${input.IndexName}sk` : 'sk';
      const all = rows.map(stored);
      const start = input.ExclusiveStartKey
        ? all.findIndex(r => r[sk] === input.ExclusiveStartKey[sk]) + 1
        : 0;
      const page = all.slice(start, start + (input.Limit ?? all.length));
      const wantsApproved = Object.values(input.ExpressionAttributeValues).includes('approved');
      const last = page[page.length - 1];
      return {
        Items: page.filter(r => !r.deletedAt && (!wantsApproved || r.status === 'approved')),
        LastEvaluatedKey:
          last && start + page.length < all.length
            ? {
                pk: last.pk,
                sk: last.sk,
                [`${input.IndexName}pk`]: last[`${input.IndexName}pk`],
                [sk]: last[sk],
              }
            : undefined,
      };
    },
  }));
  const unused = vi.fn();
  EventEntity.setClient({
    query,
    get: unused,
    put: unused,
    delete: unused,
    update: unused,
    scan: unused,
    batchWrite: unused,
    batchGet: unused,
    transactWrite: unused,
    transactGet: unused,
    createSet: unused,
  } as never);
});

const lists = {
  festival: (p?: object) => listEventsByFestival('f1', p),
  venue: (p?: object) => listEventsByVenue('v1', p),
  organiser: (p?: object) => listEventsByOrganiser('o1', p),
  'art form': (p?: object) => listEventsByArtForm('carnatic', p),
};

describe.each(Object.entries(lists))('concerts by %s', (_, list) => {
  it('leaves out drafts, submitted and deleted concerts', async () => {
    rows = [
      { id: 'draft', status: 'draft' },
      { id: 'yes', status: 'approved' },
      { id: 'waiting', status: 'submitted' },
      { id: 'gone', status: 'approved', deletedAt: '2026-12-01T00:00:00Z' },
    ];
    expect((await list()).items.map(e => e.id)).toEqual(['yes']);
  });

  it('fills each page past the drafts, and the pages together miss and repeat nothing', async () => {
    // Every approved concert sits behind a run of drafts longer than a page.
    rows = Array.from({ length: 28 }, (_, i) => ({
      id: `e${i}`,
      status: i % 4 === 3 ? 'approved' : 'draft',
    }));
    const pages: string[][] = [];
    let nextToken: string | undefined;
    do {
      const page = await list({ limit: 2, nextToken });
      pages.push(page.items.map(e => e.id));
      nextToken = page.nextToken;
    } while (nextToken);
    expect(pages[0]).toEqual(['e3', 'e7']);
    expect(pages.flat()).toEqual(['e3', 'e7', 'e11', 'e15', 'e19', 'e23', 'e27']);
    // A read never shrinks to one row at a time, nor grows to a whole partition.
    expect(new Set(reads)).toEqual(new Set([2]));
  });
});

it('gives our own tools every live concert of a festival when they ask', async () => {
  rows = [
    { id: 'draft', status: 'draft' },
    { id: 'yes', status: 'approved' },
  ];
  const { items } = await listEventsByFestival('f1', { includeUnapproved: true });
  expect(items.map(e => e.id)).toEqual(['draft', 'yes']);
});
