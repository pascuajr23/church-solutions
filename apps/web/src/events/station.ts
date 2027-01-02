import { useEffect, useRef } from 'react';

const OPEN_FOR = 6 * 60 * 60 * 1000;
const RELOADED = 'stationReloadedAt';

/**
 * For a device left running as a station: the screen stays on, and the page starts fresh every few hours,
 * or after an error, but only while nobody is using it and only when online, so it never lands on an error page.
 */
export function useStation(idle: boolean) {
  const idleNow = useRef(idle);
  idleNow.current = idle;
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let cancelled = false;
    const keepAwake = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock?.request('screen');
        if (cancelled) void next?.release();
        else lock = next;
      } catch {
        // Not allowed (low battery, older browser): the device's own sleep setting applies.
      }
    };
    void keepAwake();
    document.addEventListener('visibilitychange', keepAwake);

    const started = Date.now();
    let broken = false;
    const onError = () => (broken = true);
    addEventListener('error', onError);
    addEventListener('unhandledrejection', onError);
    const timer = setInterval(() => {
      const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
      // At most one fresh start every ten minutes, so an error that comes back cannot loop.
      if (!idleNow.current || !navigator.onLine || Date.now() - last < 10 * 60 * 1000) return;
      if (broken || Date.now() - started > OPEN_FOR) {
        sessionStorage.setItem(RELOADED, String(Date.now()));
        location.reload();
      }
    }, 60 * 1000);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', keepAwake);
      removeEventListener('error', onError);
      removeEventListener('unhandledrejection', onError);
      clearInterval(timer);
      void lock?.release();
    };
  }, []);
}
