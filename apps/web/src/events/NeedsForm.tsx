import type { ChurchEvent, EventSession, VolunteerNeed } from '@church/api-contract';
import { useRef, useState } from 'react';
import { useAction } from '../api';
import { Banner, ErrorBanner } from '../components/ui';
import { SessionPicks } from './SessionPicks';

interface Row {
  key: number;
  role: string;
  needed: string;
  /** Null: every session. */
  dates: string[] | null;
}

/** The roles an event needs, for every date or only for some, such as a choir or a guest instrument. */
export function NeedsForm({
  event,
  sessions,
  current,
  needs,
  onDirty,
}: {
  event: ChurchEvent;
  sessions: EventSession[];
  current: EventSession;
  needs: VolunteerNeed[];
  onDirty: (dirty: boolean) => void;
}) {
  const next = useRef(needs.length);
  // Dates that are over are left out, so what is saved is what is ticked on the screen.
  const [rows, setRows] = useState<Row[]>(() =>
    needs.map((n, key) => ({
      key,
      role: n.role,
      needed: String(n.needed),
      dates: n.sessionIds?.length ? n.sessionIds.filter((id) => sessions.some((s) => s.id === id)) : null,
    })),
  );
  const save = useAction('setVolunteerNeeds', () => onDirty(false));
  const edit = (list: Row[]) => {
    setRows(list);
    onDirty(true);
    if (!save.isIdle) save.reset();
  };
  const change = (key: number, part: Partial<Row>) =>
    edit(rows.map((r) => (r.key === key ? { ...r, ...part } : r)));
  const { error } = save;
  const missing = rows.some((r) => r.dates && !r.dates.length);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // An empty list would mean every date.
        if (missing) return;
        save.mutate({
          params: { id: event.id },
          body: {
            needs: rows.map((r) => ({
              role: r.role.trim(),
              needed: Number(r.needed),
              sessionIds: r.dates ?? [],
            })),
          },
        });
      }}
    >
      <p className="hint">
        People with an account can ask to serve in these roles, and you or the ministry head approves. Roles
        of a ministry are only offered to its members.
      </p>
      {rows.map((row, i) => (
        <fieldset key={row.key}>
          <div className="need-row">
            <label>
              Role
              <input
                value={row.role}
                required
                maxLength={80}
                placeholder="Usher, or Guest violin"
                list="volunteer-roles"
                autoComplete="off"
                onChange={(e) => change(row.key, { role: e.target.value })}
              />
            </label>
            <label>
              People
              <input
                type="number"
                min={1}
                max={500}
                required
                value={row.needed}
                onChange={(e) => change(row.key, { needed: e.target.value })}
              />
            </label>
          </div>
          {error?.problem.fields?.[`needs.${i}.role`] && (
            <p className="field-error">{error.problem.fields[`needs.${i}.role`]}</p>
          )}
          {sessions.length > 1 && (
            <label>
              When
              <select
                value={row.dates ? 'some' : 'all'}
                onChange={(e) => change(row.key, { dates: e.target.value === 'all' ? null : [current.id] })}
              >
                <option value="all">{event.recurring ? 'Every date' : 'Every session'}</option>
                <option value="some">Only chosen dates</option>
              </select>
            </label>
          )}
          {row.dates && (
            <SessionPicks
              event={event}
              sessions={sessions}
              current={current}
              value={row.dates}
              onChange={(dates) => change(row.key, { dates })}
            />
          )}
          {row.dates && !row.dates.length && (
            <p className="field-error">Choose at least one coming date, or remove this role.</p>
          )}
          {row.dates && event.recurring && (
            <p className="hint">Dates planned later are not included. Come back to add them.</p>
          )}
          <button
            type="button"
            className="link"
            aria-label={`Remove the role ${row.role}`}
            onClick={() => edit(rows.filter((r) => r.key !== row.key))}
          >
            Remove this role
          </button>
        </fieldset>
      ))}
      {!rows.length && <p>No roles yet.</p>}
      {error?.problem.fields?.needs && <p className="field-error">{error.problem.fields.needs}</p>}
      <ErrorBanner error={error} />
      {save.isSuccess && <Banner tone="good">Saved.</Banner>}
      <div className="actions">
        <button
          type="button"
          disabled={rows.length >= 50}
          onClick={() => edit([...rows, { key: next.current++, role: '', needed: '1', dates: null }])}
        >
          Add role
        </button>
        <button className="primary" disabled={save.isPending || missing}>
          Save roles
        </button>
      </div>
    </form>
  );
}
