import type { UnknownStateError } from '@openauthjs/openauth/error';

/**
 * OpenAuth calls this when it has lost track of a sign-in: the cookie expired, or the sign-in
 * finished in another browser. There is nowhere to redirect to, so the page says what to do.
 */
export async function signInErrorPage(error: UnknownStateError, req: Request): Promise<Response> {
  console.warn('[issuer] sign-in state lost:', new URL(req.url).pathname, error.message);
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Please sign in again - Rasika.life</title>
</head>
<body style="font-family: system-ui, sans-serif; max-width: 30rem; margin: 4rem auto; padding: 0 1rem">
<h1>Please sign in again</h1>
<p>Your sign-in took too long, or finished in a different browser.</p>
<p><a href="https://rasika.life/auth/login">Sign in to Rasika.life</a></p>
</body>
</html>`,
    { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
