/**
 * Reading a poster takes Gemini longer than a web request may last (80 to 170 seconds seen, and
 * CloudFront gives up at 30). So the upload starts a job, a worker Lambda runs it, and the page
 * asks for the result until the job ends.
 */
import { Entity } from 'electrodb';
import type { EntityItem } from 'electrodb';
import { dynamoClient } from '../../db/client';

export const PosterJobEntity = new Entity(
  {
    model: { entity: 'posterJob', version: '1', service: 'rasikalife' },
    attributes: {
      jobId: { type: 'string', required: true },
      status: { type: ['pending', 'running', 'done', 'queued', 'failed'] as const, required: true },
      posterUploadId: { type: 'string', required: true },
      posterUrl: { type: 'string', required: true },
      posterOgUrl: { type: 'string' },
      posterHash: { type: 'string' },
      existingFestivalId: { type: 'string' },
      createdBy: { type: 'string', required: true },
      isModerator: { type: 'boolean', required: true },
      festivalId: { type: 'string' },
      eventIds: { type: 'list', items: { type: 'string' }, default: () => [] },
      error: { type: 'string' },
      startedAt: { type: 'string', required: true },
    },
    indexes: {
      primary: {
        pk: { field: 'pk', composite: ['jobId'], template: 'POSTER_JOB#${jobId}' },
        sk: { field: 'sk', composite: [], template: '#METADATA' },
      },
    },
  },
  { client: dynamoClient, table: process.env.DYNAMODB_TABLE || 'RasikaLifeTable' }
);

export type PosterJob = EntityItem<typeof PosterJobEntity>;

/** Longer than the worker's 5 minute timeout, so a job past this age is dead. */
export const POSTER_JOB_STALE_MS = 6 * 60 * 1000;

const FAILED_MESSAGE =
  'Failed to extract event details from the poster. Please try again or enter details manually.';
const QUOTA_MESSAGE =
  'The AI reading limit is used up for now. Try again later, or enter the details manually.';

const isUnfinished = (job: PosterJob) => job.status === 'pending' || job.status === 'running';
const isStale = (job: PosterJob, now: Date) =>
  now.getTime() - Date.parse(job.startedAt) > POSTER_JOB_STALE_MS;

export interface PosterJobInput {
  posterUploadId: string;
  posterUrl: string;
  posterOgUrl?: string;
  posterHash?: string;
  existingFestivalId?: string;
  userId: string;
  isModerator: boolean;
}

/**
 * The job id comes from the file's hash, so the same person uploading the same file while it is
 * still being read joins that job instead of making a second set of drafts.
 */
export async function createPosterJob(
  input: PosterJobInput,
  now = new Date()
): Promise<{ jobId: string; isNew: boolean }> {
  const jobId = `${input.userId}:${input.posterHash ?? input.posterUploadId}`;
  const existing = await getPosterJob(jobId, now);
  if (existing && isUnfinished(existing)) return { jobId, isNew: false };

  const { userId, ...rest } = input;
  // `put` replaces the item, so no result from an earlier run survives.
  await PosterJobEntity.put({
    ...rest,
    jobId,
    createdBy: userId,
    status: 'pending',
    startedAt: now.toISOString(),
  }).go();
  return { jobId, isNew: true };
}

/** A job that outlived the worker reads as failed. */
export async function getPosterJob(jobId: string, now = new Date()): Promise<PosterJob | null> {
  const { data } = await PosterJobEntity.get({ jobId }).go();
  if (!data) return null;
  if (isUnfinished(data) && isStale(data, now)) {
    return { ...data, status: 'failed', error: FAILED_MESSAGE };
  }
  return data;
}

export async function failPosterJob(jobId: string, error = FAILED_MESSAGE): Promise<void> {
  await PosterJobEntity.patch({ jobId }).set({ status: 'failed', error }).go();
}

export interface PosterJobSteps {
  extract: (job: PosterJob) => Promise<{ festivalId?: string; eventIds: string[] }>;
  /** Keeps the poster for a moderator when it cannot be read. */
  queue: (job: PosterJob) => Promise<unknown>;
}

/** Never throws for a poster that cannot be read: the job records how it ended. */
export async function runPosterJob(jobId: string, steps: PosterJobSteps): Promise<void> {
  const job = await getPosterJob(jobId);
  if (!job || job.status !== 'pending') return;
  // Claim it: the condition makes a second delivery of the same invoke fail here.
  await PosterJobEntity.patch({ jobId })
    .set({ status: 'running' })
    .where((attr, op) => op.eq(attr.status, 'pending'))
    .go();

  try {
    const { festivalId, eventIds } = await steps.extract(job);
    await PosterJobEntity.patch({ jobId }).set({ status: 'done', festivalId, eventIds }).go();
  } catch (error) {
    console.error('[posterJob] extraction failed', jobId, error);
    const message = (error as { status?: unknown })?.status === 429 ? QUOTA_MESSAGE : undefined;
    // A moderator sees the error and retries by hand. Anyone else gets the poster saved as a
    // draft, which a moderator re-extracts from the draft queue.
    if (job.isModerator) return failPosterJob(jobId, message);
    try {
      await steps.queue(job);
      await PosterJobEntity.patch({ jobId }).set({ status: 'queued' }).go();
    } catch (queueError) {
      console.error('[posterJob] could not keep the poster', jobId, queueError);
      await failPosterJob(jobId, message);
    }
  }
}
