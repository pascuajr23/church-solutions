import type { AttendanceRecord, ChurchEvent } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, Loaded, Reason, Status } from '../components/ui';
import { dateTime, fieldText, sessionLabel } from '../lib';
import { useCan } from '../session';

const METHODS = {
  qr: 'QR code',
  barcode: 'Barcode or typed ID',
  manual_search: 'Name search',
  staff_override: 'Approved without registration',
};

export function AttendanceTab({ event }: { event: ChurchEvent }) {
  const can = useCan();
  const several = event.sessions.length > 1;
  const [voiding, setVoiding] = useState<AttendanceRecord | null>(null);
  const cancel = useAction('voidAttendance', () => setVoiding(null));
  return (
    <>
      <Loaded of={useApi<AttendanceRecord[]>('listAttendance', { id: event.id }, undefined, 15_000)}>
        {(records) =>
          records.length ? (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Church ID</th>
                  {several && <th>Session</th>}
                  <th>Checked in</th>
                  <th>How</th>
                  <th>By</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id} className={r.status === 'voided' ? 'voided' : ''}>
                    <td data-label="Name">
                      {r.lastName}, {r.firstName}
                    </td>
                    <td data-label="Church ID">{r.churchId}</td>
                    {several && (
                      <td data-label="Session">
                        {event.sessions.filter((s) => s.id === r.sessionId).map(sessionLabel)}
                      </td>
                    )}
                    <td data-label="Checked in">{dateTime(r.checkedInAt)}</td>
                    <td data-label="How">
                      {METHODS[r.method]}
                      {r.overrideReason && `: ${r.overrideReason}`}
                    </td>
                    <td data-label="By">
                      {r.checkedInBy}
                      {r.stationLabel && `, ${r.stationLabel}`}
                    </td>
                    <td className="keep">
                      {r.status === 'voided' ? (
                        <>
                          <Status value="voided" /> by {r.voidedBy}: {r.voidReason}
                        </>
                      ) : (
                        can('attendance.correct') && (
                          <button className="link" onClick={() => setVoiding(r)}>
                            Void
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>Nobody has checked in yet.</p>
          )
        }
      </Loaded>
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
              params: { id: event.id, attendanceId: voiding.id },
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
