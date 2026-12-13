import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electrodb', () => ({
  // A class, because the code calls it with `new` and vitest cannot construct an arrow function.
  Entity: vi.fn(
    class {
      get = vi.fn();
      put = vi.fn();
      patch = vi.fn();
    }
  ),
}));

import {
  POSTER_JOB_STALE_MS,
  PosterJobEntity,
  createPosterJob,
  getPosterJob,
  runPosterJob,
} from './poster-job';

const now = new Date('2026-12-13T10:00:00.000Z');
const input = {
  posterUploadId: 'upload-1',
  posterUrl: 'https://example.com/poster.jpg',
  posterHash: 'hash-1',
  userId: 'user-1',
  isModerator: false,
};
const job = {
  jobId: 'user-1:hash-1',
  status: 'pending',
  createdBy: 'user-1',
  isModerator: false,
  startedAt: new Date().toISOString(),
};

/** Every value `.set()` got, in order. */
let sets: Record<string, unknown>[] = [];

function stored(data: unknown) {
  vi.mocked(PosterJobEntity.get).mockReturnValue({
    go: vi.fn().mockResolvedValue({ data }),
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  sets = [];
  vi.mocked(PosterJobEntity.put).mockReturnValue({ go: vi.fn() } as never);
  vi.mocked(PosterJobEntity.patch).mockReturnValue({
    set: (value: Record<string, unknown>) => {
      sets.push(value);
      const chain = { where: () => chain, go: vi.fn() };
      return chain;
    },
  } as never);
});

describe('createPosterJob', () => {
  it('stores a pending job keyed on the user and the file', async () => {
    stored(undefined);
    expect(await createPosterJob(input, now)).toEqual({ jobId: 'user-1:hash-1', isNew: true });
    expect(PosterJobEntity.put).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', createdBy: 'user-1' })
    );
  });

  it('joins a job that is still being read', async () => {
    stored({ ...job, status: 'running', startedAt: now.toISOString() });
    expect((await createPosterJob(input, now)).isNew).toBe(false);
    expect(PosterJobEntity.put).not.toHaveBeenCalled();
  });

  it('starts again once the last run has ended', async () => {
    stored({ ...job, status: 'done' });
    expect((await createPosterJob(input, now)).isNew).toBe(true);
  });
});

describe('getPosterJob', () => {
  it('reads a job older than the worker can live as failed', async () => {
    stored({
      ...job,
      status: 'running',
      startedAt: new Date(now.getTime() - POSTER_JOB_STALE_MS - 1).toISOString(),
    });
    expect((await getPosterJob(job.jobId, now))?.status).toBe('failed');
  });
});

describe('runPosterJob', () => {
  const steps = () => ({
    extract: vi.fn().mockResolvedValue({ festivalId: 'f1', eventIds: ['e1'] }),
    queue: vi.fn(),
  });

  it('records the drafts it made', async () => {
    stored(job);
    await runPosterJob(job.jobId, steps());
    expect(sets).toEqual([
      { status: 'running' },
      { status: 'done', festivalId: 'f1', eventIds: ['e1'] },
    ]);
  });

  it('does nothing for a job that already started', async () => {
    stored({ ...job, status: 'running' });
    const s = steps();
    await runPosterJob(job.jobId, s);
    expect(s.extract).not.toHaveBeenCalled();
  });

  it('keeps the poster when it cannot be read', async () => {
    stored(job);
    const s = steps();
    s.extract.mockRejectedValue(new Error('boom'));
    await runPosterJob(job.jobId, s);
    expect(s.queue).toHaveBeenCalled();
    expect(sets.at(-1)).toEqual({ status: 'queued' });
  });

  it('tells a moderator the quota is used up', async () => {
    stored({ ...job, isModerator: true });
    const s = steps();
    s.extract.mockRejectedValue(Object.assign(new Error('quota'), { status: 429 }));
    await runPosterJob(job.jobId, s);
    expect(s.queue).not.toHaveBeenCalled();
    expect(sets.at(-1)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('limit'),
    });
  });
});
