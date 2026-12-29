import type { Archive, ChurchEvent } from '@church/api-contract';
import { urlFor, useAction, useApi } from '../api';
import { ErrorBanner, Loaded } from '../components/ui';
import { dateTime } from '../lib';

export function ReportsTab({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const save = useAction('createArchive');
  return (
    <>
      <section>
        <h2>Current report</h2>
        <p>Everyone who registered or attended, with times. Opens in Excel.</p>
        <a className="button primary" href={urlFor('attendanceCsv', params)} download>
          Download report
        </a>
      </section>
      <section>
        <h2>Saved copies</h2>
        <p>A copy is saved by itself after check-in closes. Save another one if you correct records later.</p>
        <Loaded of={useApi<Archive[]>('listArchives', params)}>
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
