import { Badge, Button, PageTitle, Select, Table, TableScroll, Td, Th, Tr } from '@rasika/ui';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { Link, data, useFetcher, useLoaderData } from 'react-router';
import { Chrome } from '~/components/chrome';
import { createServerClient, errorMessage } from '~/lib/api.server';
import { requireAdmin } from '~/lib/auth.server';
import { ADMIN_EXTRA_COPY } from '~/lib/copy';
import { pageMeta } from '~/lib/meta';
import { USER_ROLES, formatSignIn, isUserRole, roleTone } from '~/lib/users';

export const meta = () => pageMeta(ADMIN_EXTRA_COPY.usersTitle);

export async function loader({ request }: LoaderFunctionArgs) {
  await requireAdmin(request);
  const trpc = await createServerClient(request);
  const users = await trpc.user.list.query();
  return data({ users });
}

export async function action({ request }: ActionFunctionArgs) {
  await requireAdmin(request);
  const form = await request.formData();
  const userId = form.get('userId');
  const role = form.get('role');
  if (typeof userId !== 'string' || !userId || !isUserRole(role)) {
    return data({ error: 'Choose a role.' }, { status: 400 });
  }
  try {
    const trpc = await createServerClient(request);
    await trpc.user.updateRole.mutate({ userId, role });
    return data({ ok: true as const });
  } catch (error) {
    return data({ error: errorMessage(error) }, { status: 500 });
  }
}

function RoleForm({ id, name, role }: { id: string; name: string; role: string }) {
  const fetcher = useFetcher<typeof action>();
  const error = fetcher.data && 'error' in fetcher.data ? fetcher.data.error : null;
  return (
    <fetcher.Form method="post" className="flex items-center gap-2">
      <input type="hidden" name="userId" value={id} />
      <Select name="role" defaultValue={role} aria-label={`Role for ${name}`} className="w-36">
        {USER_ROLES.map(r => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </Select>
      <Button type="submit" variant="outline" pending={fetcher.state !== 'idle'}>
        Save
      </Button>
      {error ? (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      ) : null}
    </fetcher.Form>
  );
}

export default function Users() {
  const { users } = useLoaderData<typeof loader>();
  return (
    <Chrome>
      <PageTitle className="mb-6">{ADMIN_EXTRA_COPY.usersTitle}</PageTitle>
      <TableScroll>
        <Table>
          <thead>
            <Tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th>WhatsApp</Th>
              <Th>Role</Th>
              <Th>Change role</Th>
              <Th>Last signed in</Th>
            </Tr>
          </thead>
          <tbody>
            {users.map(user => (
              <Tr key={user.id}>
                <Td>
                  <Link to={`/users/${user.id}`} className="font-medium underline">
                    {user.name}
                  </Link>
                </Td>
                <Td className="text-muted-foreground">{user.email}</Td>
                <Td className="text-muted-foreground">{user.whatsappMasked ?? ''}</Td>
                <Td>
                  <Badge tone={roleTone(user.role)}>{user.role}</Badge>
                </Td>
                <Td>
                  <RoleForm id={user.id} name={user.name} role={user.role} />
                </Td>
                <Td className="text-muted-foreground">{formatSignIn(user.lastSignedInAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableScroll>
    </Chrome>
  );
}
