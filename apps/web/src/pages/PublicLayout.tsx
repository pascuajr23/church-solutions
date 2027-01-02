import type { Me } from '@church/api-contract';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Footer } from '../components/Footer';
import { useApi } from '../api';
import { useSettings } from '../session';
import { t } from '../strings';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { churchName } = useSettings();
  // Only looks at what is already known. A visitor needs no request for this.
  const signedIn = useApi<Me>('me', undefined, undefined, undefined, false).data;
  return (
    <>
      <a className="skip-link no-print" href="#main-content">
        Skip to main content
      </a>
      <div className="public">
        <header className="public-bar no-print">
          <Link to="/">
            <img className="logo" src="/logo.png" alt="" width={34} height={34} />
            {churchName || t.ccf}
          </Link>
          <Link className="button primary" to="/events">
            {signedIn ? t.openApp : t.signIn}
          </Link>
        </header>
        <main id="main-content">{children}</main>
      </div>
      <Footer />
    </>
  );
}
