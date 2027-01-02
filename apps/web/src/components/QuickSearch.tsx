import type { Attendee, EventSummary, Page } from '@church/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { call } from '../api';
import { useCan } from '../session';

/** Not advertised: the / key on any page finds a person or an event and opens it. */
export function QuickSearch() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      setOpen(true);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  return open ? <Finder onClose={() => setOpen(false)} /> : null;
}

interface Hit {
  to: string;
  label: string;
  hint: string;
  kind: 'Person' | 'Event';
}

function Finder({ onClose }: { onClose: () => void }) {
  const can = useCan();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const q = useDeferredValue(term.trim());
  useEffect(() => dialog.current?.showModal(), []);
  const people = useQuery({
    queryKey: ['quickPeople', q],
    queryFn: () => call<Page<Attendee>, 'listAttendees'>('listAttendees', { query: { q } }),
    enabled: q.length >= 2 && can('attendee.read'),
  });
  const events = useQuery({
    queryKey: ['quickEvents', q],
    // Coming events first, then ones already over.
    queryFn: async () => {
      const find = (when: 'upcoming' | 'past') =>
        call<Page<EventSummary>, 'listEvents'>('listEvents', { query: { when, q } });
      const [coming, past] = await Promise.all([find('upcoming'), find('past')]);
      return { items: [...coming.items, ...past.items] };
    },
    enabled: q.length >= 2,
  });
  const hits: Hit[] = [
    ...(events.data?.items ?? []).slice(0, 5).map((e) => ({
      to: `/events/${e.id}`,
      label: e.name,
      hint: e.branchName,
      kind: 'Event' as const,
    })),
    ...(people.data?.items ?? []).slice(0, 8).map((a) => ({
      to: `/attendees/${a.id}`,
      label: `${a.firstName} ${a.lastName}`,
      hint: a.churchId,
      kind: 'Person' as const,
    })),
  ];
  const go = (hit?: Hit) => {
    if (!hit) return;
    dialog.current?.close();
    void navigate(hit.to);
  };
  const searching = q.length >= 2 && (people.isFetching || events.isFetching);
  return (
    <dialog ref={dialog} className="quick-search" onClose={onClose} aria-label="Search">
      <input
        type="search"
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls="quick-search-list"
        aria-activedescendant={hits[active] ? `quick-hit-${active}` : undefined}
        autoFocus
        placeholder={can('attendee.read') ? 'A name, phone, Church ID or event' : 'An event name'}
        aria-label="Search"
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((i) => Math.min(hits.length - 1, i + 1));
          else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
          else if (e.key === 'Enter') go(hits[active]);
          else return;
          e.preventDefault();
        }}
      />
      <ul id="quick-search-list" role="listbox" aria-label="Results">
        {hits.map((h, i) => (
          <li
            key={h.to}
            id={`quick-hit-${i}`}
            role="option"
            aria-selected={i === active}
            onClick={() => go(h)}
            onMouseEnter={() => setActive(i)}
          >
            <span className="status plain">{h.kind}</span>
            <strong>{h.label}</strong>
            <span className={h.kind === 'Person' ? 'hint id-code' : 'hint'}>{h.hint}</span>
          </li>
        ))}
      </ul>
      <p className="hint" aria-live="polite">
        {q.length < 2
          ? 'Type at least two letters. Arrow keys move, Enter opens, Esc closes.'
          : searching
            ? 'Searching…'
            : hits.length
              ? ''
              : 'Nothing matches.'}
      </p>
    </dialog>
  );
}
