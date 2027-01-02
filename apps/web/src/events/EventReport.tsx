import type {
  ChurchEvent,
  Dashboard,
  ReportTemplate,
  ReportTemplateFile,
  Volunteer,
} from '@church/api-contract';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, call, useAction, useApi } from '../api';
import { timeRange } from '../components/When';
import { ErrorBanner, Field, Loaded } from '../components/ui';
import { longDate } from '../lib';
import { useMe } from '../session';
import { fillTemplate } from './fillTemplate';

/** The numbers a template can ask for, as {{name}}. Shown on the page so people know what to type. */
export function reportValues(
  event: ChurchEvent,
  totals: Dashboard | undefined,
  volunteers: Volunteer[],
  by: string,
) {
  const first = event.sessions[0];
  const last = event.sessions.at(-1);
  return {
    event_name: event.name,
    event_code: event.eventCode,
    date: first ? longDate(first.startsAt) : '',
    end_date: last ? longDate(last.endsAt) : '',
    time: first ? timeRange(first.startsAt, first.endsAt) : '',
    place: event.locationText ?? '',
    satellite: event.branchName,
    sessions: String(event.sessions.length),
    registered: String(totals?.registered ?? event.registeredCount),
    attended: String(event.checkedInCount),
    attended_registered: String(totals?.attendedRegistered ?? ''),
    walk_ins: String(totals?.attendedUnregistered ?? ''),
    not_attended: String(totals?.notAttended ?? ''),
    attendance_percent: totals ? `${totals.attendancePercent}%` : '',
    volunteers: String(new Set(volunteers.map((v) => v.attendeeId)).size),
    kids_checked_in: String(totals?.kids?.children ?? ''),
    kids_picked_up: String(totals?.kids?.pickedUp ?? ''),
    kids_turned_away: String(totals?.kids?.refused ?? ''),
    kids_ratio_breaches: String(totals?.kids?.breaches ?? ''),
    prepared_by: by,
    printed_on: longDate(new Date().toISOString()),
  };
}

/** A page laid out for paper. The browser's print turns it into a PDF. */
export function EventReportPage() {
  const { id = '' } = useParams();
  const me = useMe();
  const totals = useApi<Dashboard>('dashboard', { id }).data;
  const volunteers = useApi<Volunteer[]>('listVolunteers', { id }).data ?? [];
  return (
    <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>
      {(event) => {
        const v = reportValues(event, totals, volunteers, me.fullName);
        const sessionName = (sessionId: string) => {
          const s = event.sessions.find((x) => x.id === sessionId);
          return s ? (s.name ?? longDate(s.startsAt)) : '';
        };
        return (
          <article className="report">
            <p className="no-print actions">
              <Link to={`/events/${id}/reports`}>Back to the event</Link>
              <button className="primary" onClick={() => window.print()}>
                Print or save as PDF
              </button>
            </p>
            <header>
              <p className="hint">
                {v.satellite} · Event report · {v.printed_on}
              </p>
              <h1>{event.name}</h1>
              <p>
                {v.date}
                {v.end_date !== v.date && ` to ${v.end_date}`}, {v.time}
                {v.place && ` · ${v.place}`}
              </p>
            </header>
            <dl className="report-figures">
              {(
                [
                  ['Registered', v.registered],
                  ['Came', v.attended],
                  ['Came without registering', v.walk_ins],
                  ['Registered, did not come', v.not_attended],
                  ['Attendance', v.attendance_percent],
                  ['Volunteers', v.volunteers],
                  ['Children in kids rooms', v.kids_checked_in],
                  ['Children picked up', v.kids_picked_up],
                  ['Pickups turned away', v.kids_turned_away],
                  ['Kids ratio breaches', v.kids_ratio_breaches],
                ] as const
              )
                .filter(([, n]) => n !== '')
                .map(([label, n]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{n}</dd>
                  </div>
                ))}
            </dl>
            {event.sessions.length > 1 && (
              <section>
                <h2>Sessions</h2>
                <table>
                  <thead>
                    <tr>
                      <th>Session</th>
                      <th>When</th>
                      <th>Came</th>
                    </tr>
                  </thead>
                  <tbody>
                    {event.sessions.map((s) => (
                      <tr key={s.id}>
                        <td>{s.name ?? '–'}</td>
                        <td>
                          {longDate(s.startsAt)}, {timeRange(s.startsAt, s.endsAt)}
                        </td>
                        <td>{s.checkedInCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {!!totals?.satellites.length && (
              <section>
                <h2>By satellite</h2>
                <table>
                  <thead>
                    <tr>
                      <th>Satellite</th>
                      <th>Registered</th>
                      <th>Came</th>
                    </tr>
                  </thead>
                  <tbody>
                    {totals.satellites.map((s) => (
                      <tr key={s.name}>
                        <td>{s.name}</td>
                        <td>{s.registered}</td>
                        <td>{s.attended}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {volunteers.length > 0 && (
              <section>
                <h2>Volunteers</h2>
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Role</th>
                      <th>Session</th>
                    </tr>
                  </thead>
                  <tbody>
                    {volunteers.map((x) => (
                      <tr key={`${x.sessionId}-${x.attendeeId}`}>
                        <td>{x.displayName}</td>
                        <td>{x.role}</td>
                        <td>{sessionName(x.sessionId)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <footer className="report-sign">
              <div>
                <span>Prepared by</span>
                <strong>{v.prepared_by}</strong>
              </div>
              <div>
                <span>Noted by</span>
                <strong>&nbsp;</strong>
              </div>
            </footer>
          </article>
        );
      }}
    </Loaded>
  );
}

/** Their own Word or Excel form with {{placeholders}}, filled from this event and downloaded ready to print. */
export function ReportTemplates({ event }: { event: ChurchEvent }) {
  const me = useMe();
  const list = useApi<ReportTemplate[]>('listReportTemplates');
  const upload = useAction('uploadReportTemplate', () => setAdding(false));
  const remove = useAction('deleteReportTemplate');
  const [adding, setAdding] = useState(false);
  const [filling, setFilling] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const download = async (t: ReportTemplate) => {
    setFilling(t.id);
    setError(null);
    try {
      const [file, totals, volunteers] = await Promise.all([
        call<ReportTemplateFile>('reportTemplateFile', { params: { id: t.id } }),
        call<Dashboard>('dashboard', { params: { id: event.id } }).catch(() => undefined),
        call<Volunteer[]>('listVolunteers', { params: { id: event.id } }).catch(() => []),
      ]);
      const bytes = Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0));
      const blob = await fillTemplate(bytes, reportValues(event, totals, volunteers, me.fullName));
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${event.name} - ${file.fileName}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e
          : new ApiError({ code: 'INTERNAL', title: 'That file could not be filled in.' }),
      );
    } finally {
      setFilling('');
    }
  };
  return (
    <section className="panel">
      <h2>Your report forms</h2>
      <p>
        Upload your own Word or Excel form. Type placeholders where the numbers go, such as{' '}
        <code>{'{{registered}}'}</code>, and download it filled in, ready to print and submit.
      </p>
      <details>
        <summary>Placeholders you can use</summary>
        <p className="hint">
          {Object.keys(reportValues(event, undefined, [], ''))
            .map((k) => `{{${k}}}`)
            .join('  ')}
        </p>
      </details>
      <ErrorBanner error={error ?? remove.error} />
      <Loaded of={list}>
        {(templates) =>
          templates.length ? (
            <ul className="rows">
              {templates.map((t) => (
                <li key={t.id}>
                  <div>
                    <strong>{t.name}</strong>
                    <span className="hint">
                      {t.fileName} · {t.branchName}
                    </span>
                  </div>
                  <div className="actions">
                    <button className="primary" disabled={filling === t.id} onClick={() => void download(t)}>
                      {filling === t.id ? 'Filling in…' : 'Download filled in'}
                    </button>
                    {t.canDelete && (
                      <button className="link" onClick={() => remove.mutate({ params: { id: t.id } })}>
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">No forms yet.</p>
          )
        }
      </Loaded>
      {adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const file = form.get('file') as File;
            void file.arrayBuffer().then((buffer) => {
              let text = '';
              for (const b of new Uint8Array(buffer)) text += String.fromCharCode(b);
              upload.mutate({
                body: { name: String(form.get('name')).trim(), fileName: file.name, content: btoa(text) },
              });
            });
          }}
        >
          <Field label="Name" name="name" required maxLength={120} error={upload.error} />
          <Field
            label="Word or Excel file"
            name="file"
            type="file"
            accept=".docx,.xlsx"
            required
            error={upload.error}
          />
          <ErrorBanner error={upload.error} />
          <div className="actions">
            <button type="button" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button className="primary" disabled={upload.isPending}>
              Upload
            </button>
          </div>
        </form>
      ) : (
        <button onClick={() => setAdding(true)}>Upload a form</button>
      )}
    </section>
  );
}
