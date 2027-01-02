import type { ChurchEvent, SessionHeadcount } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Field, Loaded } from '../components/ui';
import { dateTime, fieldText, longDate } from '../lib';
import { SessionTabs } from './shared';

const RECENT = 12;

/** For an event without check-in, such as a Sunday service: what was counted by hand at each date. */
export function HeadcountTab({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const counts = useApi<SessionHeadcount[]>('listHeadcounts', params);
  const started = event.sessions.filter((s) => Date.parse(s.startsAt) <= Date.now()).slice(-RECENT);
  const [picked, setPicked] = useState('');
  const session = started.find((s) => s.id === picked) ?? started.at(-1);
  if (!session) return <p>No date has started yet. You can write the count down once a service begins.</p>;
  return (
    <section className="panel">
      <h2>Head count</h2>
      <p>
        Nobody is checked in at this event, so write down who came at each date. First-timers are among the
        men and women you counted.
      </p>
      <SessionTabs
        sessions={started}
        value={session.id}
        onChange={setPicked}
        note={(s) => {
          const n = counts.data?.find((c) => c.sessionId === s.id);
          return n ? `${n.male + n.female} counted` : 'Not counted';
        }}
      />
      <Loaded of={counts}>
        {(list) => (
          <CountForm
            key={session.id}
            eventId={event.id}
            sessionId={session.id}
            title={longDate(session.startsAt)}
            saved={list.find((c) => c.sessionId === session.id)}
          />
        )}
      </Loaded>
    </section>
  );
}

function CountForm({
  eventId,
  sessionId,
  title,
  saved,
}: {
  eventId: string;
  sessionId: string;
  title: string;
  saved?: SessionHeadcount;
}) {
  const save = useAction('saveHeadcount');
  const [figures, setFigures] = useState({
    male: saved?.male ?? 0,
    female: saved?.female ?? 0,
  });
  const whole = (form: FormData, name: string) => Math.max(0, Math.trunc(Number(form.get(name)) || 0));
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        save.mutate({
          params: { id: eventId, sessionId },
          body: {
            male: whole(form, 'male'),
            female: whole(form, 'female'),
            firstTimersMale: whole(form, 'firstTimersMale'),
            firstTimersFemale: whole(form, 'firstTimersFemale'),
            newBelievers: whole(form, 'newBelievers'),
            notes: fieldText(form, 'notes') || null,
          },
        });
      }}
    >
      <h3>{title}</h3>
      <div className="pair">
        <Field
          label="Men"
          name="male"
          type="number"
          inputMode="numeric"
          min={0}
          defaultValue={saved?.male ?? 0}
          onChange={(e) => setFigures({ ...figures, male: Number(e.target.value) || 0 })}
          error={save.error}
        />
        <Field
          label="Women"
          name="female"
          type="number"
          inputMode="numeric"
          min={0}
          defaultValue={saved?.female ?? 0}
          onChange={(e) => setFigures({ ...figures, female: Number(e.target.value) || 0 })}
          error={save.error}
        />
      </div>
      <div className="pair">
        <Field
          label="First-time men"
          name="firstTimersMale"
          type="number"
          inputMode="numeric"
          min={0}
          max={figures.male}
          defaultValue={saved?.firstTimersMale ?? 0}
          error={save.error}
        />
        <Field
          label="First-time women"
          name="firstTimersFemale"
          type="number"
          inputMode="numeric"
          min={0}
          max={figures.female}
          defaultValue={saved?.firstTimersFemale ?? 0}
          error={save.error}
        />
      </div>
      <Field
        label="New believers"
        name="newBelievers"
        type="number"
        inputMode="numeric"
        min={0}
        defaultValue={saved?.newBelievers ?? 0}
        hint="Those who received Christ at this service."
        error={save.error}
      />
      <Field
        label="Notes (optional)"
        name="notes"
        maxLength={500}
        defaultValue={saved?.notes ?? ''}
        hint="Anything worth remembering, such as the weather, a guest speaker or a special program."
        error={save.error}
      />
      <p>
        <strong>{figures.male + figures.female}</strong> in all.
      </p>
      <ErrorBanner error={save.error} />
      {save.isSuccess && <Banner tone="good">Head count saved.</Banner>}
      <button className="primary" disabled={save.isPending}>
        {saved ? 'Save changes' : 'Save head count'}
      </button>
      {saved && (
        <p className="hint">
          Last saved {dateTime(saved.updatedAt)}
          {saved.recordedBy && ` by ${saved.recordedBy}`}.
        </p>
      )}
    </form>
  );
}
