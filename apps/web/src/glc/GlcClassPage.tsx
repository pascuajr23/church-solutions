import type { GlcClass } from '@church/api-contract';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Scanner } from '../components/Scanner';
import { Split } from '../components/Split';
import { Banner, Dialog, ErrorBanner, Loaded } from '../components/ui';
import { DateTile, timeRange } from '../components/When';
import { ScanPerson } from '../dgroups/ScanPerson';
import { WhoCame } from '../dgroups/WhoCame';
import { SideList } from '../events/EventPage';
import { dayAndTime, longDate, shortDate } from '../lib';
import { useCan, useMe } from '../session';
import { ClassForm } from './ClassForm';
import { ClassStatus, count, GlcStatus } from './GlcRecords';
import { progressOf } from './progress';
import '../people.css';

type Student = GlcClass['students'][number];

export function GlcClassPage() {
  const { id = '' } = useParams();
  return (
    <div className="events-page">
      <Split label="Events" list={<SideList open={id} />}>
        <Loaded of={useApi<GlcClass>('getGlcClass', { id })}>
          {(c) => (
            <div className="event-open">
              <Link className="back no-print" to="/events">
                All events
              </Link>
              <Details key={c.id} glc={c} />
            </div>
          )}
        </Loaded>
      </Split>
    </div>
  );
}

function Details({ glc }: { glc: GlcClass }) {
  const several = useMe().places.length > 1;
  const [mode, setMode] = useState<'view' | 'edit' | 'finished' | 'cancelled'>('view');
  const status = useAction('setGlcClassStatus', () => setMode('view'));
  const params = { id: glc.id };
  const open = glc.status === 'open';
  const unfinished = glc.students.filter((s) => s.status === 'enrolled').length;
  if (mode === 'edit') return <ClassForm glc={glc} onClose={() => setMode('view')} />;
  return (
    <>
      <div className="title-row">
        <div>
          <h1>{glc.name}</h1>
          <p>
            GLC class, {glc.courseName}
            {glc.teacherName && `, taught by ${glc.teacherName}`}
          </p>
          <p className="hint">
            {shortDate(glc.startsAt)} to {shortDate(glc.endsAt)}
            {glc.locationText && ` · ${glc.locationText}`}
            {several && ` · ${glc.branchName}`}
          </p>
          {!open && <ClassStatus value={glc.status} />}
        </div>
        <div className="actions">
          {open ? (
            <>
              <button onClick={() => setMode('edit')}>Edit</button>
              <button onClick={() => setMode('finished')}>Finish class</button>
              <button onClick={() => setMode('cancelled')}>Cancel class</button>
            </>
          ) : (
            <button
              disabled={status.isPending}
              onClick={() => status.mutate({ params, body: { status: 'open' } })}
            >
              Open again
            </button>
          )}
        </div>
      </div>
      {mode === 'view' && <ErrorBanner error={status.error} />}
      <div className="class-panels">
        <Sessions glc={glc} open={open} />
        <Students glc={glc} open={open} />
      </div>
      {(mode === 'finished' || mode === 'cancelled') && (
        <Dialog
          title={mode === 'finished' ? `Finish ${glc.name}?` : `Cancel ${glc.name}?`}
          confirm={mode === 'finished' ? 'Finish class' : 'Cancel class'}
          danger={mode === 'cancelled'}
          busy={status.isPending}
          error={status.error}
          onClose={() => {
            setMode('view');
            status.reset();
          }}
          onConfirm={() => status.mutate({ params, body: { status: mode } })}
        >
          {mode === 'finished' ? (
            <p>
              {unfinished
                ? `${count(unfinished, 'student')} did not complete the course yet. Complete or drop them first if you can.`
                : 'Every student is completed or dropped.'}{' '}
              You can open the class again later.
            </p>
          ) : (
            <p>
              Its coming sessions no longer take the location, and students no longer see it as coming. What
              was recorded stays, and you can open the class again.
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

function Sessions({ glc, open }: { glc: GlcClass; open: boolean }) {
  const started = glc.sessions.filter((s) => Date.parse(s.startsAt) <= Date.now());
  const [id, setId] = useState((started.at(-1) ?? glc.sessions[0])?.id);
  // Ticks that are not saved yet, for each session, so looking at another one loses nothing.
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const save = useAction('setGlcAttendance');
  const [scanned, setScanned] = useState('');
  const session = glc.sessions.find((s) => s.id === id) ?? glc.sessions[0];
  if (!session) return null;
  const came = drafts[session.id] ?? session.attendeeIds;
  const people = glc.students
    .filter((s) => s.status !== 'dropped' || session.attendeeIds.includes(s.attendeeId))
    .map((s) => ({ id: s.attendeeId, name: s.displayName, note: s.otherSatellite }));
  const early = Date.parse(session.startsAt) > Date.now();
  const forget = () =>
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== session.id)));
  return (
    <section className="panel">
      <h2>Attendance</h2>
      <div className="session-chips" role="group" aria-label="Sessions">
        {glc.sessions.map((s) => (
          <button
            key={s.id}
            aria-pressed={s.id === session.id}
            aria-label={`${s.topic ?? 'Session'}, ${dayAndTime(s.startsAt)}, ${s.attendeeIds.length} came${drafts[s.id] ? ', not saved' : ''}`}
            onClick={() => {
              setId(s.id);
              save.reset();
            }}
          >
            <DateTile iso={s.startsAt} />
            <span className="hint">
              {drafts[s.id] ? 'Not saved' : s.attendeeIds.length ? `${s.attendeeIds.length} came` : '–'}
            </span>
          </button>
        ))}
      </div>
      <div>
        <h3>{session.topic ?? `Session ${glc.sessions.indexOf(session) + 1}`}</h3>
        <p className="hint">
          {longDate(session.startsAt)}, {timeRange(session.startsAt, session.endsAt)}
        </p>
      </div>
      {early && <p className="hint">This session has not started yet.</p>}
      {!people.length ? (
        <p>Add students first.</p>
      ) : open ? (
        <>
          <div className="actions">
            <ScanPerson
              onPick={(p) => {
                if (!people.some((x) => x.id === p.id))
                  return setScanned(`${p.firstName} ${p.lastName} is not a student in this class.`);
                if (came.includes(p.id))
                  return setScanned(`${p.firstName} ${p.lastName} is already checked in.`);
                // A scan checks them in at once, keeping any ticks not saved yet.
                save.mutate(
                  { params: { id: glc.id }, body: { sessionId: session.id, attendeeIds: [...came, p.id] } },
                  { onSuccess: () => (forget(), setScanned(`${p.firstName} ${p.lastName} is checked in.`)) },
                );
              }}
            />
          </div>
          {scanned && <Banner tone="info">{scanned}</Banner>}
          <WhoCame
            people={people}
            came={came}
            onChange={(ids) => setDrafts({ ...drafts, [session.id]: ids })}
          />
          <ErrorBanner error={save.error} />
          <div className="actions">
            <button
              className="primary"
              disabled={!drafts[session.id] || save.isPending}
              onClick={() =>
                save.mutate(
                  { params: { id: glc.id }, body: { sessionId: session.id, attendeeIds: came } },
                  { onSuccess: forget },
                )
              }
            >
              Save attendance
            </button>
          </div>
        </>
      ) : (
        <p>
          {people
            .filter((p) => came.includes(p.id))
            .map((p) => p.name)
            .join(', ') || 'Nobody was ticked.'}
        </p>
      )}
    </section>
  );
}

function Students({ glc, open }: { glc: GlcClass; open: boolean }) {
  const active = glc.students.filter((s) => s.status !== 'dropped');
  const dropped = glc.students.filter((s) => s.status === 'dropped');
  return (
    <section className="panel">
      <h2>Students</h2>
      <p className="hint">
        To complete: {glc.minAttendance}% attendance
        {glc.requirements.length > 0 && ` and ${count(glc.requirements.length, 'requirement')}`}.
      </p>
      {open && <Enroll glc={glc} />}
      {active.length ? (
        <ul className="rows">
          {active.map((s) => (
            <StudentRow key={s.attendeeId} glc={glc} student={s} open={open} />
          ))}
        </ul>
      ) : (
        <p>Nobody is enrolled yet.</p>
      )}
      {dropped.length > 0 && (
        <details>
          <summary>{dropped.length} dropped</summary>
          <ul className="rows">
            {dropped.map((s) => (
              <StudentRow key={s.attendeeId} glc={glc} student={s} open={open} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function StudentRow({ glc, student, open }: { glc: GlcClass; student: Student; open: boolean }) {
  const can = useCan();
  const several = useMe().places.length > 1;
  const [confirming, setConfirming] = useState<'complete' | 'drop' | null>(null);
  const update = useAction('updateGlcEnrollment', () => setConfirming(null));
  const { attended, percent, missing, ready } = progressOf(glc, student);
  const params = { id: glc.id };
  const send = (body: { status?: Student['status']; requirementsDone?: string[]; anyway?: boolean }) =>
    update.mutate(
      { params, body: { attendeeId: student.attendeeId, ...body } },
      { onError: (e) => e.code === 'NOT_FINISHED' && setConfirming('complete') },
    );
  const enrolled = student.status === 'enrolled';
  // Shown at once, before the server has answered.
  const sent = update.isPending ? update.variables.body?.requirementsDone : undefined;
  const done = sent ?? student.requirementsDone;
  return (
    <li className="student">
      <div>
        {can('attendee.read') && (several || !student.otherSatellite) ? (
          <Link to={`/attendees/${student.attendeeId}`}>{student.displayName}</Link>
        ) : (
          <strong>{student.displayName}</strong>
        )}
        <span className="hint">
          <span className="id-code">{student.churchId}</span>
          {student.otherSatellite && `, from ${student.otherSatellite}`}
        </span>
      </div>
      {!enrolled && (
        <div className="end">
          <GlcStatus value={student.status} />
          {student.completedAt && <span className="hint">{shortDate(student.completedAt)}</span>}
        </div>
      )}
      <div className="student-progress">
        <progress aria-label={`Attendance of ${student.displayName}`} value={percent} max={100} />
        <span className={percent >= glc.minAttendance ? 'enough' : 'hint'}>
          {percent}%, {attended} of {glc.sessions.length} sessions
        </span>
      </div>
      {glc.requirements.length > 0 && (
        <div className="ticks">
          {glc.requirements.map((r) => (
            <label key={r} className="tick">
              <input
                type="checkbox"
                checked={done.includes(r)}
                disabled={!open || !enrolled || update.isPending}
                onChange={(e) =>
                  send({
                    requirementsDone: e.target.checked ? [...done, r] : done.filter((x) => x !== r),
                  })
                }
              />
              <span>{r}</span>
            </label>
          ))}
        </div>
      )}
      {!confirming && <ErrorBanner error={update.error} />}
      {open && (
        <div className="quiet-actions">
          {enrolled ? (
            <>
              <button
                className={ready ? 'primary' : undefined}
                aria-label={`Complete ${student.displayName}`}
                disabled={update.isPending}
                onClick={() => (ready ? send({ status: 'completed' }) : setConfirming('complete'))}
              >
                Complete
              </button>
              <button
                className="link"
                aria-label={`Drop ${student.displayName}`}
                onClick={() => setConfirming('drop')}
              >
                Drop
              </button>
            </>
          ) : (
            <button
              className="link"
              aria-label={`Put ${student.displayName} back in the class`}
              disabled={update.isPending}
              onClick={() => send({ status: 'enrolled' })}
            >
              Put back in the class
            </button>
          )}
        </div>
      )}
      {confirming && (
        <Dialog
          title={
            confirming === 'drop'
              ? `Drop ${student.displayName}?`
              : `${student.displayName} is not finished yet`
          }
          confirm={confirming === 'drop' ? 'Drop from class' : 'Complete anyway'}
          danger={confirming === 'drop'}
          busy={update.isPending}
          error={update.error}
          onClose={() => {
            setConfirming(null);
            update.reset();
          }}
          onConfirm={() =>
            send(confirming === 'drop' ? { status: 'dropped' } : { status: 'completed', anyway: true })
          }
        >
          {confirming === 'drop' ? (
            <p>What was recorded stays, and you can put them back later.</p>
          ) : (
            <ul className="plain">
              {percent < glc.minAttendance && (
                <li>
                  Attendance is {percent}%, and the course asks for {glc.minAttendance}%.
                </li>
              )}
              {missing.map((r) => (
                <li key={r}>Not done: {r}</li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
    </li>
  );
}

function Enroll({ glc }: { glc: GlcClass }) {
  const [scanning, setScanning] = useState(false);
  const [name, setName] = useState('');
  const enroll = useAction('enrollGlc');
  // The Church ID also works for someone from another satellite, and the record's own id does not.
  const send = (credential: string, who: string) => {
    if (enroll.isPending) return;
    setName(who);
    enroll.mutate({ params: { id: glc.id }, body: { credential } });
  };
  return (
    <div className="enroll">
      <PersonPicker label="Add a student" onPick={(p) => send(p.churchId, `${p.firstName} ${p.lastName}`)} />
      <button type="button" aria-expanded={scanning} onClick={() => setScanning(!scanning)}>
        {scanning ? 'Close the camera' : 'Scan an ID card'}
      </button>
      {scanning && <Scanner onScan={(text) => send(text, 'The person on that card')} />}
      {enroll.isSuccess && <Banner tone="good">{name} is enrolled.</Banner>}
      <ErrorBanner error={enroll.error} />
    </div>
  );
}
