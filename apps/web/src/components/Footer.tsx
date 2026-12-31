import { Link } from 'react-router';
import { useSettings } from '../session';
import { t } from '../strings';

export function Footer({ small }: { small?: boolean }) {
  const { churchName, privacyContact } = useSettings();
  return (
    <footer className={small ? 'footer small no-print' : 'footer no-print'}>
      <div>
        <p className="footer-name">
          {!small && <img className="logo" src="/logo.png" alt="" width={34} height={34} />}
          {churchName || t.ccf}
        </p>
        <nav aria-label={t.legalLinks}>
          {t.legal.map(([to, label]) => (
            <Link key={to} to={to}>
              {label}
            </Link>
          ))}
        </nav>
        {!small && privacyContact && (
          <p id="contact" className="hint break">
            {t.contactText(privacyContact)}
          </p>
        )}
      </div>
    </footer>
  );
}
