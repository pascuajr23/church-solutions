import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useSettings } from '../session';
import { t } from '../strings';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { churchName } = useSettings();
  return (
    <main className="public">
      <div className="public-bar no-print">
        <Link to="/">
          <img className="logo" src="/logo.png" alt="" width={34} height={34} />
          {churchName}
        </Link>
        <Link className="button primary" to="/events">
          {t.signIn}
        </Link>
      </div>
      {children}
    </main>
  );
}
