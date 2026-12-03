import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The owner set the weekly digest to Sunday 20:00 IST (2026-12-03). SST cron
// runs in UTC, so 20:00 IST is 14:30Z. The day-before reminder stays at 18:00 IST.
const notify = readFileSync(join(__dirname, '../../../../infra/notify.ts'), 'utf8');

describe('notify cron schedules', () => {
  it('sends the weekly digest on Sunday at 20:00 IST', () => {
    expect(notify).toContain("schedule: 'cron(30 14 ? * SUN *)'");
  });

  it('sends the day-before reminder daily at 18:00 IST', () => {
    expect(notify).toContain("schedule: 'cron(30 12 * * ? *)'");
  });
});
