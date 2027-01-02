import type { Branch, ImportRow } from '@church/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { type ApiError, call, urlFor, useApi } from '../api';
import { Banner, ErrorBanner, Field } from '../components/ui';
import { useHere, useMe } from '../session';

const TONE: Record<ImportRow['status'], string> = {
  ready: 'good',
  added: 'good',
  updated: 'good',
  unchanged: 'plain',
  warning: 'warn',
  duplicate: 'warn',
  skipped: 'bad',
};
const LABEL: Record<ImportRow['status'], string> = {
  ready: 'Ready',
  added: 'Added',
  updated: 'Updated',
  unchanged: 'No change',
  warning: 'Added, with a problem',
  duplicate: 'Duplicate',
  skipped: 'Not added',
};

/** Download the template or everyone, fill it in, check it, then import it. */
export function ImportPeople() {
  const branches = useApi<Branch[]>('listBranches');
  const { home } = useMe();
  const here = useHere();
  const active = branches.data?.filter((b) => b.isActive && b.kind === 'satellite') ?? [];
  const [branchId, setBranchId] = useState(here?.kind === 'satellite' ? here.id : home.id);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<{ checked: boolean; rows: ImportRow[] } | null>(null);
  const client = useQueryClient();
  const run = useMutation<ImportRow[], ApiError, boolean>({
    mutationFn: (check) =>
      call('importPeople', {
        body: { branchId, csv: file!.csv, check, ...(check ? {} : { consent: true as const }) },
        timeout: 600_000,
      }),
    onSuccess: async (rows, check) => {
      setResult({ checked: check, rows });
      if (!check) await client.invalidateQueries();
    },
  });

  const choose = async (picked?: File) => {
    setResult(null);
    setConsent(false);
    run.reset();
    setFile(picked ? { name: picked.name, csv: await picked.text() } : null);
  };
  const count = (...s: ImportRow['status'][]) => result?.rows.filter((r) => s.includes(r.status)).length ?? 0;
  const willChange = count('ready');

  return (
    <div className="person import">
      <h1>Import people</h1>
      {active.length > 1 && (
        <div className="field">
          <label htmlFor="import-branch">Satellite</label>
          <select
            id="import-branch"
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setResult(null);
              setConsent(false);
            }}
          >
            {active.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>
          <span className="hint">
            New people get Church IDs of this satellite. D-groups and ministries are looked up here.
          </span>
        </div>
      )}

      <h2>1. Download a file</h2>
      <p>
        Fill it in with Excel or Google Sheets and save it as CSV. Leave <code>church_id</code> empty for new
        people: the system gives each of them a Church ID and card. The lines starting with # list the
        D-groups, ministries and staff roles you can use.
      </p>
      <div className="actions">
        <a className="button" href={urlFor('peopleTemplate', {}, { branchId })} download>
          Download empty template
        </a>
        <a className="button" href={urlFor('exportPeople', {}, { branchId })} download>
          Download everyone
        </a>
      </div>
      <p className="hint">
        With everyone, add new people as new lines, or fill in a D-group, ministry or staff role for someone
        already there. Uploading it again only adds what is new. It never changes or removes what is already
        saved. Change details such as names or phone numbers on the person&rsquo;s page.
      </p>

      <h2>2. Upload it</h2>
      <div className="field">
        <label htmlFor="import-file">CSV file</label>
        <input
          id="import-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => void choose(e.target.files?.[0])}
        />
      </div>
      <div className="actions">
        <button className="primary" disabled={!file || run.isPending} onClick={() => run.mutate(true)}>
          {run.isPending && run.variables ? 'Checking…' : 'Check file'}
        </button>
      </div>
      <p className="hint">Checking saves nothing. It shows duplicates and problems first.</p>
      <ErrorBanner error={run.error} />

      {result && (
        <>
          <h2>{result.checked ? '3. Check the results' : 'Done'}</h2>
          <Banner tone={count('skipped', 'duplicate', 'warning') ? 'warn' : 'good'}>
            {result.checked
              ? `${willChange} ready, ${count('unchanged')} with no change, ${count('duplicate')} duplicates, ${count('skipped')} with problems.`
              : `${count('added')} added, ${count('updated')} updated, ${count('warning')} added with a problem, ${count('duplicate')} duplicates, ${count('skipped')} not added.`}
            {result.checked &&
              count('duplicate', 'skipped') > 0 &&
              ' Fix those lines and check again, or import the rest and leave them out.'}
          </Banner>
          <table>
            <thead>
              <tr>
                <th>Line</th>
                <th>Name</th>
                <th>Result</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {result.rows
                .filter((r) => r.status !== 'unchanged')
                .map((r) => (
                  <tr key={r.line}>
                    <td>{r.line}</td>
                    <td>{r.attendeeId ? <Link to={`/attendees/${r.attendeeId}`}>{r.name}</Link> : r.name}</td>
                    <td>
                      <span className={`status ${TONE[r.status]}`}>{LABEL[r.status]}</span>
                    </td>
                    <td>
                      {r.churchId && <span className="id-code">{r.churchId}</span>}
                      {r.churchId && r.message && '. '}
                      {r.message}
                      {r.candidates?.map((c, i) =>
                        c.id ? (
                          <div key={c.id}>
                            Maybe <Link to={`/attendees/${c.id}`}>{c.displayName}</Link>,{' '}
                            <span className="id-code">{c.churchId}</span>
                          </div>
                        ) : (
                          <div key={i}>Maybe {c.displayName ?? 'someone'} from another satellite</div>
                        ),
                      )}
                      {r.setupToken && (
                        <div>
                          Sign-in link, to send them:{' '}
                          <code>{`${location.origin}/set-password#${r.setupToken}`}</code>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {result.checked && willChange > 0 && (
            <>
              <Field
                type="checkbox"
                name="consent"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                label="Everyone new in this file heard or read the privacy notice and agreed to it, also to us keeping details that show their faith. For anyone under 18, their parent or guardian agreed."
              />
              <div className="actions">
                <button
                  className="primary"
                  disabled={!consent || run.isPending}
                  onClick={() => run.mutate(false)}
                >
                  {run.isPending && !run.variables
                    ? 'Importing…'
                    : `Import ${willChange} ${willChange === 1 ? 'line' : 'lines'}`}
                </button>
              </div>
            </>
          )}
          {!result.checked && count('added', 'updated', 'warning') > 0 && (
            <p className="hint">
              Print new people&rsquo;s cards from their pages. Sign-in links are shown only once: copy them
              now.
            </p>
          )}
        </>
      )}
    </div>
  );
}
