import { decideLoginLock } from '@rasika/core/shared/login-lock';
import { Button, EmptyState } from '@rasika/ui';
import type { LoaderFunctionArgs } from 'react-router';
import { data, redirect, useLoaderData } from 'react-router';
import { authClient, commitSession, getSession } from '~/lib/auth.server';
import { ADMIN_EXTRA_COPY } from '~/lib/copy';
import { pageMeta } from '~/lib/meta';
import { safeRedirectTo } from '~/lib/redirect-to';

/**
 * The callback URL is built from **this** origin, not the main site's.
 *
 * Signing in from `admin.rasika.life` and being returned to `rasika.life` is the failure the
 * plan's §3.4 checklist names. The OpenAuth issuer already allows any `*.rasika.life` host, so
 * nothing else has to change there; the Google console still needs this origin's callback added
 * to its redirect allowlist.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const callbackUrl = `${url.origin}/auth/callback`;
  const session = await getSession(request);

  const redirectTo = url.searchParams.get('redirectTo');
  // Only a path, and `startsWith('/')` is not that check, see `safeRedirectTo`.
  const safe = safeRedirectTo(redirectTo, '');

  // Two overlapping login attempts produce two PKCE challenges and the second exchange fails
  // with invalid_grant, so a second login is refused for 2 minutes. It shows a page here, not a
  // redirect to `/`: `requireUser` sends signed-out visitors back to this URL, so a redirect
  // would loop or hide the reason. "Start again" comes back with `restart=1`.
  // See docs/troubleshooting/auth-invalid-grant.md.
  const decision = decideLoginLock({
    challenge: session.get('pkce_challenge'),
    timestamp: session.get('pkce_timestamp'),
    restart: url.searchParams.get('restart') === '1',
    now: Date.now(),
  });
  if (decision.locked) {
    return data({ safe }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  if (decision.clear) {
    session.unset('pkce_challenge');
    session.unset('pkce_timestamp');
  }

  const { url: authUrl, challenge } = await authClient.authorize(callbackUrl, 'code', {
    pkce: true,
  });

  session.set('pkce_challenge', JSON.stringify(challenge));
  session.set('pkce_timestamp', Date.now());
  if (safe) {
    session.set('redirect_to', safe);
  }

  return redirect(authUrl, { headers: { 'Set-Cookie': await commitSession(session) } });
}

export const meta = () => pageMeta(ADMIN_EXTRA_COPY.signInLockTab);

/** Shown only when a sign-in is already running. Every other path redirects. */
export default function SignInInProgress() {
  const { safe } = useLoaderData<typeof loader>();
  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <EmptyState
        title={ADMIN_EXTRA_COPY.signInLockTitle}
        action={
          <form method="get" action="/auth/login">
            <input type="hidden" name="restart" value="1" />
            {safe ? <input type="hidden" name="redirectTo" value={safe} /> : null}
            <Button type="submit">{ADMIN_EXTRA_COPY.signInLockRestart}</Button>
          </form>
        }
      >
        {ADMIN_EXTRA_COPY.signInLockBody}
      </EmptyState>
    </main>
  );
}
