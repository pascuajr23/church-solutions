import type { MyVolunteering, PublicSatellite } from '@church/api-contract';
import { useState } from 'react';
import { useApi } from '../api';
import { Loaded } from '../components/ui';
import { Attend } from '../events/Attend';
import { useMe } from '../session';
import { OpenSlots } from './OpenSlots';

/** Other satellites show up only here, for people who go looking for them. */
export function Elsewhere() {
  const { home } = useMe();
  const [id, setId] = useState('');
  const satellites = useApi<PublicSatellite[]>('publicSatellites');
  return (
    <>
      <section className="panel">
        <h2>Serve or join at another satellite</h2>
        <p>Your account and your Church ID work at every satellite.</p>
        <Loaded of={satellites}>
          {(list) => (
            <label className="search">
              Satellite
              <select value={id} onChange={(e) => setId(e.target.value)}>
                <option value="" disabled>
                  Choose one
                </option>
                {list
                  .filter((s) => s.id !== home.id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </Loaded>
      </section>
      {id && (
        <div className="overview" key={id}>
          <section>
            <h2>Events to join</h2>
            <Attend elsewhere={id} />
          </section>
          <section className="panel">
            <h2>Where help is needed</h2>
            <Needed elsewhere={id} />
          </section>
        </div>
      )}
    </>
  );
}

const Needed = ({ elsewhere }: { elsewhere: string }) => (
  <Loaded of={useApi<MyVolunteering>('myVolunteering', undefined, { elsewhere })}>
    {(mine) => <OpenSlots mine={mine} />}
  </Loaded>
);
