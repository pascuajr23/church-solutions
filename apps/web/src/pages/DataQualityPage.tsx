import type { Attendee, DataGap, DataQuality, DuplicatePair } from '@church/api-contract';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Dialog, ErrorBanner, Headline, Loaded } from '../components/ui';
import { shortDate } from '../lib';
import { useCan } from '../session';
import '../people.css';

const GAPS: [DataGap, string][] = [
  ['duplicates', 'Possible duplicates'],
  ['no-birth', 'No birth date'],
  ['no-sex', 'Male or female not recorded'],
  ['no-phone', 'No phone to reach them'],
  ['no-email', 'No email'],
  ['no-guardian', 'Children without a guardian record'],
  ['no-pickup', 'Children nobody may pick up by card'],
  ['guardian-no-contact', 'Guardians with no phone or email'],
  ['bad-contact', 'Phone or email that is not valid'],
];

/** Every gap in the records of each place, how complete they are, and the likely duplicates to sort out. */
export function DataQualityPage() {
  return (
    <>
      <Link className="back" to="/attendees">
        Our people
      </Link>
      <div className="title-row">
        <Headline>Data quality</Headline>
      </div>
      <Loaded of={useApi<DataQuality>('dataQuality')}>
        {({ places }) => (
          <div className="quality-places">
            {places.map((p) => (
              <Place key={p.branchId} place={p} />
            ))}
            {!places.length && <p>No people to check yet.</p>}
          </div>
        )}
      </Loaded>
      <Duplicates />
    </>
  );
}

function Place({ place }: { place: DataQuality['places'][number] }) {
  const score = place.people ? Math.round((place.complete / place.people) * 100) : 100;
  return (
    <section className="panel">
      <h2>{place.branchName}</h2>
      <p className="quality-score">
        <strong>{score}%</strong>
        <span className="hint">
          {place.complete} of {place.people} records complete
        </span>
      </p>
      <meter min={0} max={100} low={60} high={90} optimum={100} value={score} aria-label="Records complete" />
      {place.weeks.length > 1 && <Trend weeks={place.weeks} />}
      <ul className="quality-gaps">
        {GAPS.map(([gap, label]) => (
          <li key={gap}>
            <span>{label}</span>
            {place.gaps[gap] ? (
              <Link to={`/attendees?show=${gap}`}>
                {place.gaps[gap]} <span className="visually-hidden">— show them</span>
              </Link>
            ) : (
              <span className="hint">None</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Complete records, week by week, as far back as the page was opened. */
function Trend({ weeks }: { weeks: DataQuality['places'][number]['weeks'] }) {
  const shown = weeks.map((w) => ({
    ...w,
    score: w.people ? Math.round((w.complete / w.people) * 100) : 100,
    label: new Date(`${w.week}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
  }));
  return (
    <div
      className="bars quality-trend"
      style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}
      role="img"
      aria-label={`Records complete by week: ${shown.map((w) => `${w.label} ${w.score}%`).join(', ')}`}
    >
      {shown.map((w) => (
        <div key={w.week}>
          <div className="bar-track">
            <span className="bar" style={{ height: `${Math.max(4, w.score)}%` }} data-empty={!w.score} />
          </div>
          <span className="hint">{w.label}</span>
        </div>
      ))}
    </div>
  );
}

function Duplicates() {
  const pairs = useApi<DuplicatePair[]>('duplicatePairs');
  return (
    <section className="panel">
      <h2>Likely duplicates</h2>
      <p className="hint">
        Same name and birth date, or same first name and phone. Merge the ones that are the same person, and
        mark the rest so they are not paired again.
      </p>
      <Loaded of={pairs}>
        {(list) =>
          list.length ? (
            <ul className="pairs">
              {list.map((p) => (
                <Pair key={`${p.first.id}-${p.second.id}`} pair={p} />
              ))}
            </ul>
          ) : (
            <p>None to sort out.</p>
          )
        }
      </Loaded>
    </section>
  );
}

function Pair({ pair }: { pair: DuplicatePair }) {
  const can = useCan();
  const [keep, setKeep] = useState<Attendee | null>(null);
  const differ = useAction('notDuplicates');
  const merge = useAction('mergeAttendee', () => setKeep(null));
  const other = keep && (keep.id === pair.first.id ? pair.second : pair.first);
  return (
    <li className="dup-pair">
      <div className="dup-people">
        {[pair.first, pair.second].map((p) => (
          <Side key={p.id} person={p} other={p === pair.first ? pair.second : pair.first}>
            {can('attendee.erase') && <button onClick={() => setKeep(p)}>Keep this one</button>}
          </Side>
        ))}
      </div>
      <div className="actions">
        <button
          disabled={differ.isPending}
          onClick={() => differ.mutate({ body: { firstId: pair.first.id, secondId: pair.second.id } })}
        >
          Not the same person
        </button>
      </div>
      <ErrorBanner error={differ.error} />
      {keep && other && (
        <Dialog
          title={`Merge into ${keep.firstName} ${keep.lastName}`}
          confirm="Merge permanently"
          danger
          busy={merge.isPending}
          error={merge.error}
          onClose={() => setKeep(null)}
          onConfirm={() => merge.mutate({ params: { id: keep.id }, body: { duplicateId: other.id } })}
        >
          <p>
            <span className="id-code">{keep.churchId}</span> stays. Everything on{' '}
            <span className="id-code">{other.churchId}</span> moves to it, and both QR codes keep working.
          </p>
          <p>
            Details only the other record has are not copied. Fill them in afterwards. This cannot be undone.
          </p>
        </Dialog>
      )}
    </li>
  );
}

const SAME_ANYWAY = new Set(['Church ID', 'On record since']);

/** One record, with what differs from the other one marked, so the better record is easy to pick. */
function Side({ person: p, other: o, children }: { person: Attendee; other: Attendee; children: ReactNode }) {
  const rows: [string, string | null, string | null][] = [
    ['Church ID', p.churchId, o.churchId],
    ['Birth date', p.birthDate && shortDate(p.birthDate), o.birthDate && shortDate(o.birthDate)],
    ['Phone', p.phone, o.phone],
    ['Email', p.email, o.email],
    ['Satellite', p.branchName, o.branchName],
    ['Guardian', p.guardian?.name ?? null, o.guardian?.name ?? null],
    ['D-group', p.dgroup?.name ?? null, o.dgroup?.name ?? null],
    ['Sign-in', p.staffRoles ? 'Yes' : null, o.staffRoles ? 'Yes' : null],
    ['On record since', shortDate(p.createdAt), shortDate(o.createdAt)],
  ];
  return (
    <div className="dup-side">
      <h3>
        <Link to={`/attendees/${p.id}`}>
          {p.firstName} {p.lastName}
        </Link>
      </h3>
      <dl>
        {rows.map(([label, value, theirs]) => (
          <div key={label} className={SAME_ANYWAY.has(label) || value === theirs ? undefined : 'differs'}>
            <dt>{label}</dt>
            <dd>{value ?? 'None'}</dd>
          </div>
        ))}
      </dl>
      {children}
    </div>
  );
}
