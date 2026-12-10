import { ADMIN_CSV_DOMAINS, domainToCsv } from '@rasika/core/admin/columns';
import type { LoaderFunctionArgs } from 'react-router';
import { createServerClient } from '~/lib/api.server';
import { requireAdmin } from '~/lib/auth.server';

/**
 * A resource route (no component), so React Router returns the loader's raw CSV `Response`. A UI
 * route would render an HTML document, and the browser would save that as the .csv.
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  await requireAdmin(request);
  const domain = params.domain ?? '';
  if (!ADMIN_CSV_DOMAINS[domain]) {
    throw new Response('Unknown data domain', { status: 404 });
  }

  const trpc = await createServerClient(request);
  const entities = await trpc.adminData.export.query({ domain });
  const filename = `${domain}-${new Date().toISOString().slice(0, 10)}.csv`;

  return new Response(domainToCsv(domain, entities as Record<string, unknown>[]), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
