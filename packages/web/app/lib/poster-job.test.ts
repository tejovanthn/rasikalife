import { describe, expect, it, vi } from 'vitest';
import { STILL_READING_MESSAGE, waitForPosterJob } from './poster-job';

const noSleep = () => Promise.resolve();

describe('waitForPosterJob', () => {
  it('keeps asking until the job ends, past a failed check', async () => {
    const check = vi
      .fn()
      .mockResolvedValueOnce({ status: 'running', eventIds: [] })
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ status: 'done', eventIds: ['e1'] });

    expect(await waitForPosterJob('j', check, noSleep)).toEqual({
      status: 'done',
      eventIds: ['e1'],
    });
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('gives up with a message that says not to upload again', async () => {
    const check = vi.fn().mockResolvedValue({ status: 'running', eventIds: [] });
    await expect(waitForPosterJob('j', check, noSleep)).rejects.toThrow(STILL_READING_MESSAGE);
  });
});
