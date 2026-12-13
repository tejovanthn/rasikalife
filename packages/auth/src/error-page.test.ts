import { UnknownStateError } from '@openauthjs/openauth/error';
import { describe, expect, it } from 'vitest';
import { signInErrorPage } from './error-page';

describe('signInErrorPage', () => {
  it('answers 400 with a way to sign in again', async () => {
    const response = await signInErrorPage(
      new UnknownStateError(),
      new Request('https://auth.rasika.life/google/callback')
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('https://rasika.life/auth/login');
  });
});
