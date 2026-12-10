import type { LoaderFunctionArgs } from 'react-router';
import { legacyAdminRedirect } from '~/lib/legacy-admin-redirect';

/**
 * Every `/admin/*` URL. Users and bulk data now live on `admin.rasika.life`; this keeps old
 * links working. The moderator screens stay here under `/moderator/*`.
 */
export function loader({ request }: LoaderFunctionArgs) {
  return legacyAdminRedirect(request);
}

export function action({ request }: LoaderFunctionArgs) {
  return legacyAdminRedirect(request);
}
