import { useEffect, useState } from 'react';

/** A small bar and seconds left before the screen goes back to the start by itself. */
export function Countdown({ ms, label = 'Back to the start in' }: { ms: number; label?: string }) {
  const [left, setLeft] = useState(Math.ceil(ms / 1000));
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(
      () => setLeft(Math.max(0, Math.ceil((ms - (Date.now() - started)) / 1000))),
      250,
    );
    return () => clearInterval(timer);
  }, [ms]);
  return (
    <div className="countdown" aria-hidden="true">
      <span className="countdown-bar" style={{ animationDuration: `${ms}ms` }} />
      <span className="hint">
        {label} <span className="countdown-time">{left}s</span>
      </span>
    </div>
  );
}
