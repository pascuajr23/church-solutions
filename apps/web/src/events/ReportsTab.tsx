import type { Archive, ChurchEvent, ReportDate } from '@church/api-contract';
import { urlFor, useAction, useApi } from '../api';
import { ErrorBanner, Loaded, TableBones } from '../components/ui';
import { dateTime, longDate } from '../lib';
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
        <Downloads event={event} />
        {!event.recurring && <SavedCopies event={event} />}
        {!event.recurring && <ReportTemplates event={event} />}
      </>
    )}
  </>
);

/** Only dates where someone checked in or served, newest first, each with its own files. */
function Downloads({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const dates = useApi<ReportDate[]>('reportDates', params);
  const files = (session?: string) => (
    <div className="actions">
      <a className="button" href={urlFor('attendanceCsv', params, { session })} download>
        Attendance
      </a>
      <a className="button" href={urlFor('volunteersCsv', params, { session })} download>
        Volunteers
      </a>
      <Link
        className="button primary"
        to={`/events/${event.id}/summary${session ? `?session=${session}` : ''}`}
        target="_blank"
      >
        Head count PDF
      </Link>
    </div>
  );
  return (
    <section className="panel">
      <h2>Reports by date</h2>
      <p>
        Attendance and volunteers open in Excel. The head count is one page of male, female and first-timers,
        to print or save as a PDF.
      </p>
      <Loaded
        of={dates}
        skeleton={<TableBones cols={['Date', 'Attended', 'Volunteers', 'Download']} rows={3} />}
      >
        {(list) =>
          list.length ? (
            <table className="report-dates">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Attended</th>
                  <th>Volunteers</th>
                  <th>Download</th>
                </tr>
              </thead>
              <tbody>
                {list.length > 1 && (
                  <tr>
                    <td data-label="Date">
                      <strong>Every date</strong>
                    </td>
                    <td data-label="Attended">{list.reduce((n, d) => n + d.attended, 0)}</td>
                    <td data-label="Volunteers">{list.reduce((n, d) => n + d.volunteers, 0)}</td>
                    <td data-label="Download">{files()}</td>
                  </tr>
                )}
                {list.map((d) => (
                  <tr key={d.sessionId}>
                    <td data-label="Date">
                      {longDate(d.startsAt)}
                      {d.name && <span className="hint"> · {d.name}</span>}
                    </td>
                    <td data-label="Attended">{d.attended}</td>
                    <td data-label="Volunteers">{d.volunteers}</td>
                    <td data-label="Download">{files(d.sessionId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>
              Nothing yet: dates appear here once someone checks in, a head count is written down, or someone
              is assigned to serve.
            </p>
          )
        }
      </Loaded>
    </section>
  );
}

function SavedCopies({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const save = useAction('createArchive');
  return (
    <>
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
