import type { Body } from '@church/api-contract';
import { useEffect } from 'react';
import { ApiError, call, queryClient } from '../api';

type Scan = Body<'checkIn'>;

/** Scans made while the venue had no signal, kept on this device until they are sent. */
interface Waiting {
  eventId: string;
  scan: Scan;
  key: string;
  at: string;
}
const QUEUE = 'checkinQueue';
export const readQueue = (): Waiting[] => JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as Waiting[];
const writeQueue = (list: Waiting[]) => localStorage.setItem(QUEUE, JSON.stringify(list));

/** Keeps a scan with the key it was first sent with, so sending it twice later still checks in once. */
export const saveScan = (eventId: string, scan: Scan, key: string) =>
  writeQueue([...readQueue(), { eventId, scan, key, at: new Date().toISOString() }]);

/** Sends what was saved offline, oldest first, whenever the connection comes back, and every half minute. */
export function useSendSaved(
  eventId: string,
  stationLabel: () => string | undefined,
  on: { sent: () => void; refused: (name: string, title: string) => void },
) {
  useEffect(() => {
    let sending = false;
    const flush = async () => {
      if (sending || !navigator.onLine) return;
      sending = true;
      try {
        for (const w of readQueue().filter((x) => x.eventId === eventId)) {
          try {
            await call('checkIn', {
              params: { id: w.eventId },
              body: { ...w.scan, stationLabel: stationLabel() },
              idempotencyKey: w.key,
            });
          } catch (e) {
            const error = e instanceof ApiError ? e : new ApiError({});
            if (error.code === 'NETWORK') break;
            // Sent, but refused: someone has to look at it, so it is listed instead of lost.
            if (error.code !== 'DUPLICATE_CHECKIN')
              on.refused(error.problem.displayName ?? w.scan.credential ?? '', error.message);
          }
          writeQueue(readQueue().filter((x) => x.key !== w.key));
          on.sent();
        }
        void queryClient.invalidateQueries({ queryKey: ['getEvent'] });
      } finally {
        sending = false;
      }
    };
    void flush();
    addEventListener('online', flush);
    const timer = setInterval(flush, 30_000);
    return () => {
      removeEventListener('online', flush);
      clearInterval(timer);
    };
    // The callbacks only set state, so the latest ones are not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);
}
