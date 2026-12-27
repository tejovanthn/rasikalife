import { Event } from '@rasika/core';

/** Makes drafts only, so it does not clear the site cache: approval does (`event.approveEvent`). */
export async function handler({ jobId }: { jobId: string }): Promise<void> {
  await Event.runPosterExtraction(jobId);
}
