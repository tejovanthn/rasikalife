/** The client's wait for a poster that a worker is reading. */

export interface PosterJobStatus {
  status: 'pending' | 'running' | 'done' | 'queued' | 'failed';
  festivalId?: string;
  eventIds: string[];
  error?: string;
}

export const STILL_READING_MESSAGE =
  "We're still reading this poster. Check My events in a few minutes. You don't need to upload it again.";

const POLL_MS = 3000;
/** Past the worker's 5 minute timeout, so the server has given its own answer by then. */
const MAX_POLLS = 130;

async function fetchStatus(jobId: string): Promise<PosterJobStatus | null> {
  try {
    const response = await fetch('/events/new/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'extractStatus', jobId }),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** A status check that fails is tried again: the job runs whether or not we can ask about it. */
export async function waitForPosterJob(
  jobId: string,
  check: (jobId: string) => Promise<PosterJobStatus | null> = fetchStatus,
  sleep: () => Promise<unknown> = () => new Promise(resolve => setTimeout(resolve, POLL_MS))
): Promise<PosterJobStatus> {
  for (let i = 0; i < MAX_POLLS; i++) {
    await sleep();
    const job = await check(jobId);
    if (job && job.status !== 'pending' && job.status !== 'running') return job;
  }
  throw new Error(STILL_READING_MESSAGE);
}
