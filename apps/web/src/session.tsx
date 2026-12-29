import type { Me, Permission, PublicSettings } from '@church/api-contract';
import { createContext, type ReactNode, useContext } from 'react';
import { Navigate, useLocation } from 'react-router';
import { setCsrfToken, useApi } from './api';
import { Banner } from './components/ui';

const Session = createContext<Me | null>(null);
export const useMe = () => useContext(Session)!;
export function useCan() {
  const me = useMe();
  return (...any: Permission[]) => any.some((p) => me.permissions.includes(p));
}
export const useSettings = (): PublicSettings =>
  useApi<PublicSettings>('publicSettings').data ?? { churchName: '', privacyNotice: '', privacyContact: '' };

export function RequireLogin({ children }: { children: ReactNode }) {
  const me = useApi<Me>('me');
  const { pathname } = useLocation();
  if (me.error?.code === 'UNAUTHENTICATED')
    return <Navigate to="/login" replace state={{ from: pathname }} />;
  if (!me.data)
    return (
      <main className="narrow">
        {me.error ? <Banner tone="bad">{me.error.message}</Banner> : <p role="status">Loading…</p>}
      </main>
    );
  setCsrfToken(me.data.csrfToken);
  return <Session value={me.data}>{children}</Session>;
}
