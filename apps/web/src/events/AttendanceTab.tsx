import type { AttendanceRecord, ChurchEvent, CheckInRequest } from '@church/api-contract';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { urlFor, useAction, useApi } from '../api';
import { Dialog, ErrorBanner, Reason, Skeleton, Status } from '../components/ui';
import { dateTime, fieldText, sessionLabel } from '../lib';
import { InRooms } from './CheckoutPage';
import { EventPickupLog } from './KidRooms';
import { mayAt, SessionTabs } from './shared';

const METHODS = {
  qr: 'QR code',
  barcode: 'Barcode or typed ID',
  manual_search: 'Name search',
  staff_override: 'Approved without registration',
};
const PAGE = 100;

/** Everyone who came, with the people who still wait for approval at the top of the same list. */
export function AttendanceTab({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const may = mayAt(event);
  const lists = may('event.manage', 'report.export');
  const decides = may('attendance.override');
  const [search, setSearch] = useSearchParams();
  const show = search.get('show') ?? 'all';
  const [sessionId, setSessionId] = useState('');
  const [term, setTerm] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [voiding, setVoiding] = useState<AttendanceRecord | null>(null);
  const attendance = useApi<AttendanceRecord[]>('listAttendance', params, undefined, 15_000, lists);
  const asked = useApi<CheckInRequest[]>('listCheckInRequests', params, undefined, 5_000, decides);
  const decide = useAction('decideCheckInRequest');
  const cancel = useAction('voidAttendance', () => setVoiding(null));

  const matches = (r: { sessionId: string }, name: string) =>
    (!sessionId || r.sessionId === sessionId) && name.toLowerCase().includes(term.trim().toLowerCase());
  const requests = (asked.data ?? []).filter((r) => matches(r, r.displayName));
  const waiting = requests.filter((r) => r.status === 'pending');
  const marked = show === 'declined' ? requests.filter((r) => r.status === 'rejected') : waiting;
  const came =
    show === 'all'
      ? (attendance.data ?? []).filter((r) => matches(r, `${r.firstName} ${r.lastName} ${r.churchId}`))
      : [];
  const several = event.sessions.length > 1 && !sessionId;
  const at = (id: string) => event.sessions.filter((s) => s.id === id).map(sessionLabel);
  const loading = (lists && attendance.isPending) || (decides && asked.isPending);
  const answer = (requestId: string, approve: boolean) =>
    decide.mutate({ params: { ...params, requestId }, body: { approve } });
  return (
    <>
      {event.checkout && may('nxtgen.checkin', 'checkin.perform') && (
        <>
          <InRooms event={event} />
          <EventPickupLog event={event} />
        </>
      )}
      <SessionTabs
        sessions={event.sessions}
        value={sessionId}
        onChange={setSessionId}
        all="All sessions"
        note={(s) => `${s.checkedInCount} in`}
      />
      <div className="filters">
        <label className="search">
          Search name or Church ID
          <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
        {decides && (
          <label>
            Show
            <select value={show} onChange={(e) => setSearch({ show: e.target.value }, { replace: true })}>
              <option value="all">Everyone</option>
              <option value="waiting">Waiting for approval ({waiting.length})</option>
              <option value="declined">Declined</option>
            </select>
          </label>
        )}
        {may('report.export') && (
          <a
            className="button"
            href={urlFor('attendanceCsv', params, { session: sessionId || undefined })}
            download
          >
            {sessionId ? 'Download this date' : 'Download all'}
          </a>
        )}
      </div>
      {waiting.length > 0 && show !== 'declined' && (
        <p className="hint">
          People marked “Waiting for approval” came without registering. They count as attending only after
          you approve.
        </p>
      )}
      <ErrorBanner error={decide.error ?? attendance.error ?? asked.error} />
      {loading ? (
        <Skeleton />
      ) : !marked.length && !came.length ? (
        <p>
          {show === 'waiting'
            ? 'Nobody is waiting.'
            : show === 'declined'
              ? 'Nobody was declined.'
              : term
                ? 'Nobody matches.'
                : 'Nobody has checked in yet.'}
        </p>
      ) : (
        <table className="people">
          <thead>
            <tr>
              <th>Name</th>
              {several && <th>Session</th>}
              <th>Time</th>
              <th>How</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {marked.map((r) => (
              <tr key={r.id} className="waiting">
                <td data-label="Name">
                  {r.displayName}
                  {r.status === 'pending' ? (
                    <span className="status warn tag">Waiting for approval</span>
                  ) : (
                    <Status value="rejected" tag />
                  )}
                </td>
                {several && <td data-label="Session">{at(r.sessionId)}</td>}
                <td data-label="Asked">{dateTime(r.requestedAt)}</td>
                <td data-label="Reason">
                  {r.reason}
                  <small className="hint">Asked by {r.requestedBy}</small>
                </td>
                <td>
                  {r.status === 'pending' ? (
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={decide.isPending}
                        aria-label={`Approve ${r.displayName}`}
                        onClick={() => answer(r.id, true)}
                      >
                        Approve
                      </button>
                      <button
                        disabled={decide.isPending}
                        aria-label={`Decline ${r.displayName}`}
                        onClick={() => answer(r.id, false)}
                      >
                        Decline
                      </button>
                    </div>
                  ) : (
                    r.decidedBy && `by ${r.decidedBy}`
                  )}
                </td>
              </tr>
            ))}
            {came.slice(0, shown).map((r) => (
              <tr key={r.id} className={r.status === 'voided' ? 'voided' : ''}>
                <td data-label="Name">
                  {r.lastName}, {r.firstName}
                  <small className="hint id-code">{r.churchId}</small>
                </td>
                {several && <td data-label="Session">{at(r.sessionId)}</td>}
                <td data-label="Checked in">{dateTime(r.checkedInAt)}</td>
                <td data-label="How">
                  {METHODS[r.method]}
                  {r.overrideReason && `: ${r.overrideReason}`}
                  <small className="hint">
                    {[r.checkedInBy && `by ${r.checkedInBy}`, r.stationLabel].filter(Boolean).join(', ')}
                  </small>
                </td>
                <td className="keep">
                  {r.status === 'voided' ? (
                    <>
                      <Status value="voided" /> by {r.voidedBy}: {r.voidReason}
                    </>
                  ) : (
                    may('attendance.correct') && (
                      <button
                        className="link"
                        aria-label={`Void the check-in of ${r.firstName} ${r.lastName}`}
                        onClick={() => setVoiding(r)}
                      >
                        Void
                      </button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {came.length > shown && (
        <button onClick={() => setShown(shown + PAGE)}>Show more, {came.length - shown} left</button>
      )}
      {voiding && (
        <Dialog
          title="Void this check-in"
          confirm="Void check-in"
          danger
          busy={cancel.isPending}
          error={cancel.error}
          onClose={() => {
            setVoiding(null);
            cancel.reset();
          }}
          onConfirm={(form) =>
            cancel.mutate({
              params: { ...params, attendanceId: voiding.id },
              body: { reason: fieldText(form, 'reason') },
            })
          }
        >
          <p>
            {voiding.firstName} {voiding.lastName} will no longer count as attending. The original record and
            your reason are kept.
          </p>
          <Reason />
        </Dialog>
      )}
    </>
  );
}
