import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { useAction } from '../api';
import { type Card, CardWithActions } from '../components/IdCard';
import { Headline } from '../components/ui';
import { useSettings } from '../session';
import { t } from '../strings';
import { PublicLayout } from './PublicLayout';

/** The token sits after # in the address, so browsers never send it in a URL and it stays out of server logs. */
export function DigitalIdPage() {
  const token = useLocation().hash.slice(1);
  const { churchName } = useSettings();
  const { mutate, data, error } = useAction<'digitalId', Card>('digitalId');
  useEffect(() => mutate({ body: { token } }), [mutate, token]);
  return (
    <PublicLayout>
      {data && (
        <>
          <p className="no-print">{t.idHint}</p>
          <CardWithActions card={data} churchName={churchName} />
        </>
      )}
      {error && (
        <>
          <h1>{error.code === 'NETWORK' ? error.message : t.idMissing}</h1>
          <p>{t.idMissingHint}</p>
        </>
      )}
      {!data && !error && <p role="status">{t.loading}</p>}
    </PublicLayout>
  );
}

export function HomePage() {
  return (
    <PublicLayout>
      <Headline>{t.home}</Headline>
      <Link className="button" to="/events">
        {t.homeStaff}
      </Link>
    </PublicLayout>
  );
}
