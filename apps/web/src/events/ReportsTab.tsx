import type { Archive, ChurchEvent } from '@church/api-contract';
import { useState } from 'react';
import { urlFor, useAction, useApi } from '../api';
import { ErrorBanner, Loaded, TableBones } from '../components/ui';
import { dateOf, dateTime } from '../lib';
import { Link } from 'react-router';
import { ReportTemplates } from './EventReport';
import { mayAt } from './shared';
import { BySatellite, Totals } from './Totals';

export const ReportsTab = ({ event }: { event: ChurchEvent }) => (
  <>
    {!event.recurring && mayAt(event)('report.view') && (
      <>
        <Totals event={event} />
        <BySatellite event={event} />
      </>
    )}
    {mayAt(event)('report.export') && (
      <>
        {!event.recurring && (
          <section className="panel">
            <h2>Printed report</h2>
            <p>The figures, sessions, satellites and volunteers on one page, to print or save as a PDF.</p>
            <Link className="button primary" to={`/events/${event.id}/print`}>
              Open the printed report
            </Link>
          </section>
        )}
        <div className="columns">
          {!event.recurring && <Attendance event={event} />}
          <VolunteerReport event={event} />
        </div>
        {!event.recurring && <ReportTemplates event={event} />}
      </>
    )}
  </>
);

function VolunteerReport({ event }: { event: ChurchEvent }) {
  const [week, setWeek] = useState(() => dateOf(new Date().toISOString()));
  const params = { id: event.id };
  return (
    <section className="panel">
      <h2>Volunteers</h2>
      <p>Who serves at each {event.recurring ? 'date' : 'session'}, past and coming. Opens in Excel.</p>
      {event.recurring && (
        <div className="filters">
          <label>
            Any day in the week
            <input type="date" value={week} onChange={(e) => e.target.value && setWeek(e.target.value)} />
          </label>
          <a className="button primary" href={urlFor('volunteersCsv', params, { week })} download>
            Download that week
          </a>
        </div>
      )}
      <a className="button" href={urlFor('volunteersCsv', params)} download>
        {event.recurring ? 'Download every date' : 'Download volunteer report'}
      </a>
    </section>
  );
}

function Attendance({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const save = useAction('createArchive');
  return (
    <>
      <section className="panel">
        <h2>Attendance</h2>
        <p>Everyone who registered or attended, with times. Opens in Excel.</p>
        <a className="button primary" href={urlFor('attendanceCsv', params)} download>
          Download attendance report
        </a>
      </section>
      <section className="panel">
        <h2>Saved attendance copies</h2>
        <p>A copy is saved by itself after check-in closes. Save another one if you correct records later.</p>
        <Loaded
          of={useApi<Archive[]>('listArchives', params)}
          skeleton={<TableBones cols={['Saved', 'People', 'Type', 'File']} rows={3} />}
        >
          {(list) =>
            list.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Saved</th>
                    <th>People</th>
                    <th>Type</th>
                    <th>File</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((a) => (
                    <tr key={a.id}>
                      <td data-label="Saved">{dateTime(a.createdAt)}</td>
                      <td data-label="People">{a.rowCount}</td>
                      <td data-label="Type">{a.automatic ? 'Automatic' : 'Saved by staff'}</td>
                      <td data-label="File">
                        <a href={urlFor('downloadArchive', { ...params, archiveId: a.id })} download>
                          {a.filename}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>No saved copies yet.</p>
            )
          }
        </Loaded>
        <ErrorBanner error={save.error} />
        <button disabled={save.isPending} onClick={() => save.mutate({ params })}>
          Save a copy now
        </button>
      </section>
    </>
  );
}
