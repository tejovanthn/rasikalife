import { decideLoginLock } from '@rasika/core/shared/login-lock';
import type { LoaderFunctionArgs, MetaFunction } from 'react-router';
import { data, redirect, useLoaderData } from 'react-router';
import { Button } from '~/components/ui/button';
import { AUTH_COPY } from '~/lib/auth-copy';
import { authClient, commitSession, getSession } from '~/lib/auth.server';
import { readQrIntent } from '~/lib/qr-intent.server';
import { safeRedirectPath } from '~/lib/safe-redirect';

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const callbackUrl = `${url.origin}/auth/callback`;

  // Two overlapping login attempts produce two PKCE challenges and the second exchange fails
  // with invalid_grant, so a second login is refused for 2 minutes. It shows a page here, not a
  // redirect to `/`: `requireUser` sends signed-out visitors back to this URL, so a redirect
  // would loop or hide the reason. "Start again" comes back with `restart=1`.
  // See docs/troubleshooting/auth-invalid-grant.md.
  const session = await getSession(request);
  const back = safeRedirectPath(url.searchParams.get('redirectTo'));
  const decision = decideLoginLock({
    challenge: session.get('pkce_challenge'),
    timestamp: session.get('pkce_timestamp'),
    restart: url.searchParams.get('restart') === '1',
    now: Date.now(),
  });
  if (decision.locked) {
    return data({ back }, { headers: { 'Cache-Control': 'private, no-store' } });
  }

  // Generate authorize URL with PKCE
  const { url: authUrl, challenge } = await authClient.authorize(callbackUrl, 'code', {
    pkce: true,
  });

  // Store PKCE challenge in session with timestamp
  session.set('pkce_challenge', JSON.stringify(challenge));
  session.set('pkce_timestamp', Date.now());
  // Where to land after the callback. `requireUser` and the sign-in prompts pass it; until now
  // it was dropped here and every sign-in landed on the home page.
  if (back) session.set('post_login_redirect', back);
  else session.unset('post_login_redirect');

  // Bind a scanner's `qr_intent` cookie to this attempt. The openauth client makes its own OAuth
  // `state` and has no way to take ours, so the cookie's nonce is copied into this session (which
  // the callback already trusts for the PKCE challenge) and compared there.
  const intent = await readQrIntent(request);
  if (intent) session.set('qr_nonce', intent.nonce);
  else session.unset('qr_nonce');

  return redirect(authUrl, {
    headers: {
      'Set-Cookie': await commitSession(session),
    },
  });
}

export const meta: MetaFunction = () => [
  { title: AUTH_COPY.lockTab },
  { name: 'robots', content: 'noindex, nofollow' },
];

/** Shown only when a sign-in is already running. Every other path redirects. */
export default function SignInInProgress() {
  const { back } = useLoaderData<typeof loader>();
  return (
    <main className="mx-auto w-full max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">{AUTH_COPY.lockTitle}</h1>
      <p className="mt-2 text-muted-foreground">{AUTH_COPY.lockBody}</p>
      <form method="get" action="/auth/login" className="mt-6 flex justify-center">
        <input type="hidden" name="restart" value="1" />
        {back ? <input type="hidden" name="redirectTo" value={back} /> : null}
        <Button type="submit">{AUTH_COPY.lockRestart}</Button>
      </form>
    </main>
  );
}
