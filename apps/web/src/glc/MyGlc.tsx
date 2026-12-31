import type { GlcRecord } from '@church/api-contract';
import { useApi } from '../api';
import { useMe } from '../session';
import { GlcRecords } from './GlcRecords';
import '../people.css';

/** The signed-in person's own classes. Nothing at all for people who never took one. */
export function MyGlc() {
  const me = useMe();
  const records = useApi<GlcRecord[]>('myGlc').data;
  if (!records?.length) return null;
  return (
    <section className="panel">
      <h2>My GLC classes</h2>
      <GlcRecords records={records} home={me.home.name} />
    </section>
  );
}
