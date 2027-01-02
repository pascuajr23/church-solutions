import type { CareRequest } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, ErrorBanner, Headline, Loaded } from '../components/ui';
import { shortDate } from '../lib';
import { CARE_STATUS } from '../pages/MyThings';
import { CareListSection, ToCallSection } from './CareListSection';
import { CareFollowUps } from '../pages/person/CarePanel';
import { useCan } from '../session';

/** Prayer and care requests of the places the user cares for. Private ones only for those who may read them. */
export function CarePage() {
  const [done, setDone] = useState(false);
  const list = useApi<CareRequest[]>('careRequests', undefined, done ? { done: '1' } : {});
  const update = useAction('updateCareRequest');
  return (
    <>
      <Headline>Prayer and care</Headline>
      <p className="hint">
        Only the care team and pastors see these. The person is told when you pray or follow up, never your
        notes.
      </p>
      <CareListSection />
      <ToCallSection />
      <CareFollowUps />
      <LogForm />
      <label className="tick">
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> Show closed ones
        too
      </label>
      <ErrorBanner error={update.error} />
      <Loaded of={list}>
        {(requests) =>
          requests.length ? (
            <ul className="care-list">
              {requests.map((c) => (
                <li key={c.id} className="panel">
                  <p>
                    <strong>{c.name}</strong> · <span className="id-code">{c.churchId}</span> · {c.branchName}
                    {c.phone && ` · ${c.phone}`}
                  </p>
                  <p className="hint">
                    {c.kind === 'prayer' ? 'Prayer' : 'Care'}, {shortDate(c.createdAt)}
                    {c.privacy === 'pastors' && ', pastors only'}
                    {c.updatedBy && `. Last changed by ${c.updatedBy}`}
                  </p>
                  <p>{c.body}</p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget);
                      update.mutate({
                        params: { id: c.id },
                        body: {
                          status: String(form.get('status')) as CareRequest['status'],
                          notes: String(form.get('notes') ?? '').trim() || null,
                        },
                      });
                    }}
                  >
                    <div className="field">
                      <label htmlFor={`status-${c.id}`}>Status</label>
                      <select id={`status-${c.id}`} name="status" defaultValue={c.status}>
                        {Object.entries(CARE_STATUS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor={`notes-${c.id}`}>Care notes</label>
                      <textarea
                        id={`notes-${c.id}`}
                        name="notes"
                        rows={2}
                        maxLength={4000}
                        defaultValue={c.notes ?? ''}
                      />
                    </div>
                    <button disabled={update.isPending}>Save</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p>No requests waiting.</p>
          )
        }
      </Loaded>
    </>
  );
}

/** For someone who asked in person or by phone. */
function LogForm() {
  const can = useCan();
  const log = useAction('logCareRequest');
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  return (
    <details>
      <summary>Write one down for someone</summary>
      {log.isSuccess && <Banner tone="good">Saved.</Banner>}
      {who ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            log.mutate(
              {
                body: {
                  attendeeId: who.id,
                  kind: form.get('kind') === 'care' ? 'care' : 'prayer',
                  body: String(form.get('body') ?? '').trim(),
                  privacy: form.get('privacy') === 'pastors' ? 'pastors' : 'team',
                },
              },
              { onSuccess: () => setWho(null) },
            );
          }}
        >
          <p>
            For <strong>{who.name}</strong>
          </p>
          <div className="field">
            <label htmlFor="log-kind">Kind</label>
            <select id="log-kind" name="kind">
              <option value="prayer">Prayer</option>
              <option value="care">Care</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="log-body">Request</label>
            <textarea id="log-body" name="body" rows={3} required maxLength={2000} />
          </div>
          <div className="field">
            <label htmlFor="log-privacy">Who may read it</label>
            <select id="log-privacy" name="privacy">
              <option value="team">The care team</option>
              {can('care.private') && <option value="pastors">Only the pastors</option>}
            </select>
          </div>
          <ErrorBanner error={log.error} />
          <div className="actions">
            <button className="primary" disabled={log.isPending}>
              Save
            </button>
            <button type="button" onClick={() => setWho(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <PersonPicker
          label="Who is it for?"
          onPick={(p) => setWho({ id: p.id, name: `${p.firstName} ${p.lastName}` })}
        />
      )}
    </details>
  );
}
