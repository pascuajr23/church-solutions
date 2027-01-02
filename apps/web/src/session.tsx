import type { Branch, Me, Permission, Place, PublicSettings } from '@church/api-contract';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { choosePlace, chosenPlace, setCsrfToken, useApi } from './api';
import { Banner, Skeleton } from './components/ui';

const Session = createContext<Me | null>(null);
export const useMe = () => useContext(Session)!;
export function useCan() {
  const me = useMe();
  return (...any: Permission[]) => any.some((p) => me.permissions.includes(p));
}
export const useSettings = (): PublicSettings =>
  useApi<PublicSettings>('publicSettings').data ?? {
    churchName: '',
    about: '',
    privacyNotice: '',
    privacyContact: '',
    terms: '',
    noticeVersion: 0,
    pickupMinAge: 16,
  };

/** Who is signed in, also on public pages, where nobody has to be. */
export function useSignedIn() {
  const me = useApi<Me>('me');
  useEffect(() => {
    setCsrfToken(me.data?.csrfToken ?? '');
  }, [me.data?.csrfToken]);
  return me;
}

/** The church, hub or satellite the person works in now. Null while they look at several that have nothing above them. */
export function useHere(): Place | null {
  const { places } = useMe();
  const tops = topPlaces(places);
  return places.find((p) => p.id === chosenPlace()) ?? (tops.length === 1 ? tops[0]! : null);
}
export const topPlaces = (places: Place[]) => places.filter((p) => !places.some((x) => x.id === p.parentId));
/** Settings of one place. */
export const useBranches = () => useApi<Branch[]>('listBranches');

export function RequireLogin({ children }: { children: ReactNode }) {
  const me = useSignedIn();
  const { pathname, search } = useLocation();
  // A place from an earlier sign-in, or a role that was taken away, would leave every list empty.
  const stale = !!me.data && !!chosenPlace() && !me.data.places.some((p) => p.id === chosenPlace());
  useEffect(() => {
    if (stale) choosePlace('');
  }, [stale]);
  if (me.error?.code === 'UNAUTHENTICATED')
    return <Navigate to="/login" replace state={{ from: pathname + search }} />;
  if (!me.data || stale)
    return (
      <main className="narrow">
        {me.error ? <Banner tone="bad">{me.error.message}</Banner> : <Skeleton />}
      </main>
    );
  return <Session value={me.data}>{children}</Session>;
}
