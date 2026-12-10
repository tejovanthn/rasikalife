import { createContext, useContext } from 'react';
import type { SessionUser } from '~/lib/auth.server';

interface AuthContextValue {
  user: SessionUser | null;
  /** Origin of the admin app of this stage, for the header's Manage links. */
  adminUrl: string;
}

export const AuthContext = createContext<AuthContextValue>({
  user: null,
  adminUrl: 'https://admin.rasika.life',
});

export function useAuth() {
  return useContext(AuthContext);
}
