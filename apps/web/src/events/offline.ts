import type { Body } from '@church/api-contract';
import { useEffect, useState } from 'react';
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
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function readQueue(): Waiting[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - MAX_AGE_MS;
    const fresh = parsed.filter(
      (x): x is Waiting =>
        !!x && typeof x.key === 'string' && typeof x.eventId === 'string' && Date.parse(x.at) > cutoff,
    );
    if (fresh.length !== parsed.length) writeQueue(fresh);
    return fresh;
  } catch {
    return [];
  }
}
const writeQueue = (list: Waiting[]) => localStorage.setItem(QUEUE, JSON.stringify(list));
export const clearOfflineQueue = () => localStorage.removeItem(QUEUE);

/** Keeps a scan with the key it was first sent with, so sending it twice later still checks in once. */
export const saveScan = (eventId: string, scan: Scan, key: string) =>
  writeQueue([...readQueue(), { eventId, scan, key, at: new Date().toISOString() }]);

const DEVICE = 'stationDevice';
const LAST_SYNC = 'stationLastSync';
/** This device, so the stations page can tell one scanner from another. */
export function deviceId() {
  let id = localStorage.getItem(DEVICE);
  if (!id) localStorage.setItem(DEVICE, (id = crypto.randomUUID()));
  return id;
}
export const lastSync = () => localStorage.getItem(LAST_SYNC);

/** Tells the stations page how this scanner is every half minute, and whenever the connection changes. */
export function useHeartbeat(eventId: string, stationLabel: () => string | undefined) {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const beat = () => {
      setOnline(navigator.onLine);
      if (!navigator.onLine) return;
      void call('stationHeartbeat', {
        params: { id: eventId },
        body: {
          deviceId: deviceId(),
          label: stationLabel(),
          waiting: readQueue().filter((w) => w.eventId === eventId).length,
          lastSyncAt: lastSync(),
          online: navigator.onLine,
        },
      }).catch(() => {});
    };
    beat();
    addEventListener('online', beat);
    addEventListener('offline', beat);
    const timer = setInterval(beat, 30_000);
    return () => {
      removeEventListener('online', beat);
      removeEventListener('offline', beat);
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);
  return online;
}

const RETRYABLE = new Set(['NETWORK', 'UNAUTHENTICATED', 'CSRF_FAILED', 'INTERNAL', 'RATE_LIMITED']);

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
              body: { ...w.scan, stationLabel: stationLabel(), queuedAt: w.at, deviceId: deviceId() },
              idempotencyKey: w.key,
            });
          } catch (e) {
            const error = e instanceof ApiError ? e : new ApiError({});
            // Keep queued scans when offline, session expired, CSRF stale, or server temporarily unavailable.
            if (RETRYABLE.has(error.code)) break;
            // Sent, but refused: someone has to look at it, so it is listed instead of lost.
            if (error.code !== 'DUPLICATE_CHECKIN') {
              const cred = w.scan.credential ?? '';
              const label = error.problem.displayName ?? (cred.startsWith('CHV1:') ? 'Scanned card' : cred);
              on.refused(label, error.message);
            }
          }
          writeQueue(readQueue().filter((x) => x.key !== w.key));
          localStorage.setItem(LAST_SYNC, new Date().toISOString());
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
