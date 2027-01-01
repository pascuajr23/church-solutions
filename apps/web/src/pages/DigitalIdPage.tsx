import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useAction } from '../api';
import { type Card, CardWithActions } from '../components/IdCard';
import { Skeleton } from '../components/ui';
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
        <div className="digital-id">
          <p className="no-print">{t.idHint}</p>
          <CardWithActions card={data} churchName={churchName} share={false} />
        </div>
      )}
      {error && (
        <>
          <h1>{error.code === 'NETWORK' ? error.message : t.idMissing}</h1>
          <p>{t.idMissingHint}</p>
        </>
      )}
      {!data && !error && <Skeleton />}
    </PublicLayout>
  );
}
