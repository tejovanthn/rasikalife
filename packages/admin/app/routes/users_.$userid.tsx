import { PageTitle } from '@rasika/ui';
import type { LoaderFunctionArgs } from 'react-router';
import { Link, data, useLoaderData } from 'react-router';
import { Chrome } from '~/components/chrome';
import { createServerClient } from '~/lib/api.server';
import { requireAdmin } from '~/lib/auth.server';
import { ADMIN_EXTRA_COPY } from '~/lib/copy';
import { pageMeta } from '~/lib/meta';
import { formatSignIn } from '~/lib/users';

export const meta = () => pageMeta(ADMIN_EXTRA_COPY.usersTitle);

/**
 * One user. This is the only screen that shows a full WhatsApp number, and each load writes an
 * audit row (`user.adminDetail`). The root loader already sends `private, no-store`.
 */
export async function loader({ params, request }: LoaderFunctionArgs) {
  await requireAdmin(request);
  const trpc = await createServerClient(request);
  const user = await trpc.user.adminDetail.query({ userId: params.userid ?? '' });
  return data({ user });
}

export default function UserDetail() {
  const { user } = useLoaderData<typeof loader>();
  return (
    <Chrome>
      <div className="max-w-2xl space-y-4">
        <Link to="/users" className="text-sm text-muted-foreground underline">
          {ADMIN_EXTRA_COPY.usersAll}
        </Link>
        <PageTitle>{user.name}</PageTitle>
        <dl className="grid grid-cols-[10rem_1fr] gap-2 text-sm">
          <dt className="text-muted-foreground">Email</dt>
          <dd>{user.email}</dd>
          <dt className="text-muted-foreground">Role</dt>
          <dd>{user.role}</dd>
          <dt className="text-muted-foreground">WhatsApp</dt>
          <dd>
            {user.whatsappNumber ?? 'None'}
            {user.whatsappNumber ? (user.whatsappVerified ? ' (verified)' : ' (not verified)') : ''}
          </dd>
          <dt className="text-muted-foreground">Last signed in</dt>
          <dd>{formatSignIn(user.lastSignedInAt)}</dd>
        </dl>
        <p className="text-sm text-muted-foreground">{ADMIN_EXTRA_COPY.userAuditNote}</p>
      </div>
    </Chrome>
  );
}
