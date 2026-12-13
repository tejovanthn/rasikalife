import { Event } from '@rasika/core';
import { invalidateSiteCache } from '@rasika/core/site-cache';

export async function handler({ jobId }: { jobId: string }): Promise<void> {
  await Event.runPosterExtraction(jobId);
  // A poster can create a festival, which pages show.
  await invalidateSiteCache('poster extraction');
}
