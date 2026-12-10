import { ADMIN_CSV_DOMAINS, parseDomainCsv } from '@rasika/core/admin/columns';
import { Button, PageTitle, SectionTitle, buttonVariants } from '@rasika/ui';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { Link, data, useFetcher, useLoaderData } from 'react-router';
import { Chrome, FormError } from '~/components/chrome';
import { createServerClient, errorMessage } from '~/lib/api.server';
import { requireAdmin } from '~/lib/auth.server';
import { ADMIN_EXTRA_COPY } from '~/lib/copy';
import { pageMeta } from '~/lib/meta';

interface BulkImportResult {
  created: number;
  updated: number;
  errors: Array<{ index: number; name?: string; message: string }>;
}

type ActionData =
  | { error: string; parseErrors?: string[] }
  | { result: BulkImportResult; parseErrors: string[] };

export const meta = ({ data: loaderData }: { data?: { label?: string } }) =>
  pageMeta(`Manage ${loaderData?.label ?? 'data'}`);

export async function loader({ request, params }: LoaderFunctionArgs) {
  await requireAdmin(request);
  const domain = params.domain ?? '';
  const config = ADMIN_CSV_DOMAINS[domain];
  if (!config) throw new Response('Unknown data domain', { status: 404 });

  const trpc = await createServerClient(request);
  const entities = await trpc.adminData.export.query({ domain });
  return data({ domain, label: config.label, count: entities.length });
}

export async function action({ request, params }: ActionFunctionArgs) {
  await requireAdmin(request);
  const domain = params.domain ?? '';
  if (!ADMIN_CSV_DOMAINS[domain]) {
    return data({ error: ADMIN_EXTRA_COPY.dataUnknown } satisfies ActionData, { status: 404 });
  }

  const formData = await request.formData();
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return data({ error: ADMIN_EXTRA_COPY.dataNoFile } satisfies ActionData, { status: 400 });
  }

  // A parse error is reported with the rows that did read, as the site's page did.
  const { rows, errors: parseErrors } = parseDomainCsv(domain, await file.text());
  if (rows.length === 0) {
    return data({ error: ADMIN_EXTRA_COPY.dataNoRows, parseErrors } satisfies ActionData);
  }

  try {
    const trpc = await createServerClient(request);
    const result = await trpc.adminData.import.mutate({ domain, rows });
    return data({ result, parseErrors } satisfies ActionData);
  } catch (error) {
    return data({ error: errorMessage(error), parseErrors } satisfies ActionData, { status: 500 });
  }
}

export default function DataDomain() {
  const { domain, label, count } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionData>();
  const busy = fetcher.state !== 'idle';
  const actionData = fetcher.data;
  const result = actionData && 'result' in actionData ? actionData.result : null;
  const error = actionData && 'error' in actionData ? actionData.error : null;
  const parseErrors = actionData?.parseErrors ?? [];

  return (
    <Chrome>
      <div className="mx-auto max-w-3xl space-y-8">
        <div>
          <Link to="/data" className="text-sm text-muted-foreground underline">
            {ADMIN_EXTRA_COPY.dataAll}
          </Link>
          <PageTitle className="mt-2">Manage {label}</PageTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {count} record{count === 1 ? '' : 's'} in the database.
          </p>
        </div>

        <section className="space-y-3 rounded-lg border border-border p-5">
          <SectionTitle>Export</SectionTitle>
          <p className="text-sm text-muted-foreground">
            Download every record as a CSV. Edit it in a spreadsheet, then upload it below to apply
            your changes. Keep the <code className="text-xs">id</code> column intact so existing
            records are updated instead of duplicated. Linked entities (composer, ragas, venue…) use
            names. An unknown name is created on import.
          </p>
          <a
            href={`/data/${domain}/export`}
            download
            className={buttonVariants({ variant: 'primary' })}
          >
            Download {label} CSV
          </a>
        </section>

        <section className="space-y-3 rounded-lg border border-border p-5">
          <SectionTitle>Bulk upload</SectionTitle>
          <p className="text-sm text-muted-foreground">
            Rows with an existing <code className="text-xs">id</code> update that record. Rows with
            a blank <code className="text-xs">id</code> create a new one. Each row is validated on
            its own, so a bad row is reported without blocking the rest.
          </p>
          <fetcher.Form
            method="post"
            encType="multipart/form-data"
            className="flex flex-wrap items-center gap-3"
          >
            <input
              type="file"
              name="file"
              accept=".csv,text/csv"
              required
              aria-label="CSV file to upload"
              className="text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-2 file:text-sm"
            />
            <Button type="submit" pending={busy} pendingLabel="Uploading…">
              Upload CSV
            </Button>
          </fetcher.Form>

          <FormError>{error}</FormError>

          {result ? (
            <output className="block space-y-2 rounded-md bg-muted p-3 text-sm">
              <p className="font-medium">
                Created {result.created}, updated {result.updated}
                {result.errors.length > 0 ? `, ${result.errors.length} failed` : ''}.
              </p>
              {result.errors.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-destructive">
                  {result.errors.map(err => (
                    <li key={`${err.index}-${err.message}`}>
                      Row {err.index + 1}
                      {err.name ? ` (${err.name})` : ''}: {err.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </output>
          ) : null}

          {parseErrors.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-warning">
              {parseErrors.map(message => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </Chrome>
  );
}
