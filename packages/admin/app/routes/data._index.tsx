import { ADMIN_CSV_DOMAINS } from '@rasika/core/admin/columns';
import { PageTitle } from '@rasika/ui';
import type { LoaderFunctionArgs } from 'react-router';
import { Link } from 'react-router';
import { Chrome } from '~/components/chrome';
import { requireAdmin } from '~/lib/auth.server';
import { ADMIN_EXTRA_COPY } from '~/lib/copy';
import { pageMeta } from '~/lib/meta';

export const meta = () => pageMeta(ADMIN_EXTRA_COPY.dataTitle);

export async function loader({ request }: LoaderFunctionArgs) {
  await requireAdmin(request);
  return null;
}

export default function DataIndex() {
  return (
    <Chrome>
      <PageTitle>{ADMIN_EXTRA_COPY.dataTitle}</PageTitle>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">{ADMIN_EXTRA_COPY.dataLead}</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {Object.entries(ADMIN_CSV_DOMAINS).map(([slug, config]) => (
          <li key={slug}>
            <Link
              to={`/data/${slug}`}
              className="flex min-h-tap items-center rounded-lg border border-border p-4 font-medium hover:bg-accent"
            >
              {config.label}
            </Link>
          </li>
        ))}
      </ul>
    </Chrome>
  );
}
