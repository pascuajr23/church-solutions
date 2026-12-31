import type { BranchKind, ChurchEvent, EventSession, Permission } from '@church/api-contract';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { shortDate, time } from '../lib';
import { useMe } from '../session';
import { dayOnly } from './dates';

export const mayAt =
  (event: ChurchEvent) =>
  (...any: Permission[]) =>
    any.some((p) => event.may.includes(p));

/** Names the place only where it matters: a hub, the whole church, or for someone who works with several places. */
export function PlaceTag({
  event: e,
}: {
  event: { branchId: string; branchName: string; branchKind: BranchKind };
}) {
  const { home, places } = useMe();
  const own = e.branchId === home.id || places.some((p) => p.id === e.branchId);
  if (e.branchKind === 'satellite' && own && places.length < 2) return null;
  return <span className={`status plain ${e.branchKind === 'satellite' ? '' : 'info'}`}>{e.branchName}</span>;
}

/** The session people are in now, or the next one, until another is chosen. */
export function useSession(sessions: EventSession[]) {
  const [picked, setPicked] = useState('');
  const session =
    sessions.find((s) => s.id === picked) ??
    sessions.find((s) => Date.parse(s.endsAt) > Date.now()) ??
    sessions.at(-1);
  return [session, setPicked] as const;
}

/** In a row that scrolls sideways, brings the chosen one to the middle without moving the page. */
export function useInView<T extends HTMLElement>(value: string) {
  const row = useRef<T>(null);
  useEffect(() => {
    const box = row.current;
    const chosen = box?.querySelector('[aria-pressed="true"], [aria-current]')?.getBoundingClientRect();
    if (!box || !chosen) return;
    const { left, width } = box.getBoundingClientRect();
    box.scrollLeft += chosen.left + chosen.width / 2 - left - width / 2;
  }, [value]);
  return row;
}

/** One session at a time, so an event with many of them never becomes one long page. */
export function SessionTabs({
  sessions,
  value,
  onChange,
  all,
  note,
}: {
  sessions: EventSession[];
  value: string;
  onChange: (id: string) => void;
  /** Adds a first choice for every session together, with the empty value. */
  all?: string;
  note?: (s: EventSession) => ReactNode;
}) {
  const row = useInView<HTMLDivElement>(value);
  if (sessions.length < 2) return null;
  return (
    <div className="session-tabs no-print" role="group" aria-label="Session" ref={row}>
      {all && (
        <button type="button" aria-pressed={!value} onClick={() => onChange('')}>
          <strong>{all}</strong>
          <span>{sessions.length} sessions</span>
        </button>
      )}
      {sessions.map((s) => (
        <button type="button" key={s.id} aria-pressed={value === s.id} onClick={() => onChange(s.id)}>
          <strong>{s.name ?? dayOnly(s.startsAt)}</strong>
          <span>
            {s.name && `${dayOnly(s.startsAt)}, `}
            {time(s.startsAt)}
          </span>
          {note && <span className="session-note">{note(s)}</span>}
        </button>
      ))}
    </div>
  );
}

/** A list with a form or details next to it. Where there is no room for both, only the open one shows. */
export function Panes({
  children,
  side,
  label,
  onClose,
}: {
  children: ReactNode;
  side: ReactNode;
  label: string;
  onClose: () => void;
}) {
  const main = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const open = !!side;
  // The list just went away under the finger, so show the start of what replaced it.
  useEffect(() => {
    if (open && !main.current!.offsetHeight) panel.current!.scrollIntoView({ block: 'start' });
  }, [open]);
  return (
    <div className="panes">
      <div className={open ? 'panes-in has-side' : 'panes-in'}>
        <div className="pane-main" ref={main}>
          {children}
        </div>
        {open && (
          <section className="panel pane-side no-print" aria-label={label} ref={panel}>
            <div className="title-row">
              <h2>{label}</h2>
              <button type="button" className="link" onClick={onClose}>
                Close
              </button>
            </div>
            {side}
          </section>
        )}
      </div>
    </div>
  );
}
/** Room for a list and a form next to each other from the start. */
export const roomForTwo = () => matchMedia('(min-width: 1200px)').matches;

/** What a ministry head should know before asking someone to serve. It never blocks. */
export const dgroupNote = (p: { lastDgroupAt?: string | null; dgroupLate?: boolean }) =>
  !p.dgroupLate
    ? null
    : p.lastDgroupAt
      ? `Has not been to a D-group since ${shortDate(p.lastDgroupAt)}`
      : 'No D-group meeting recorded';
