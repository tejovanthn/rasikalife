import { adminOrigin } from '~/lib/qr-scan';

/**
 * The admin screens for users and bulk data moved to `admin.rasika.life`. Their old paths were
 * `/admin/users`, `/admin/users/<id>`, `/admin/data`, `/admin/data/<domain>` and its `/export`:
 * the same path minus the `/admin` prefix on the other origin. Bookmarks and old links keep
 * working. A moderator's own screens are `/moderator/*` and are not touched.
 *
 * Not cached: it depends on who asked (the stage's host), and the target needs a sign-in anyway.
 */
export function legacyAdminTarget(requestUrl: string): string {
  const url = new URL(requestUrl);
  const rest = url.pathname.replace(/^\/admin(?=\/|$)/, '').replace(/\/+$/, '');
  return `${adminOrigin(requestUrl)}${rest || '/'}${url.search}`;
}

export function legacyAdminRedirect(request: Request): Response {
  return new Response(null, {
    status: 301,
    headers: { Location: legacyAdminTarget(request.url), 'Cache-Control': 'private, no-store' },
  });
}
