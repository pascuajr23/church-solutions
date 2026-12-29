import { useEffect, useId, useRef, useState } from 'react';

/** Reads QR and Code 128 with the camera. The same code is ignored for 3 seconds, so one card gives one scan. */
export function Scanner({ onScan }: { onScan: (text: string, isQr: boolean) => void }) {
  const id = 'scan' + useId().replace(/\W/g, '');
  const [problem, setProblem] = useState(false);
  const latest = useRef(onScan);
  latest.current = onScan;

  useEffect(() => {
    let stopped = false;
    let stop = () => {};
    const last = { text: '', at: 0 };
    void (async () => {
      const { Html5Qrcode, Html5QrcodeSupportedFormats: Formats } = await import('html5-qrcode');
      if (stopped) return;
      const camera = new Html5Qrcode(id, {
        formatsToSupport: [Formats.QR_CODE, Formats.CODE_128],
        verbose: false,
      });
      const running = camera.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (w: number, h: number) => ({ width: Math.floor(w * 0.85), height: Math.floor(h * 0.7) }),
        },
        (text, result) => {
          const now = Date.now();
          if (text === last.text && now - last.at < 3000) return void (last.at = now);
          Object.assign(last, { text, at: now });
          latest.current(text, result.result.format?.format === Formats.QR_CODE);
        },
        undefined,
      );
      stop = () => void running.then(() => camera.stop()).catch(() => {});
      if (stopped) stop();
      await running;
    })().catch(() => !stopped && setProblem(true));
    return () => {
      stopped = true;
      stop();
    };
  }, [id]);

  return problem ? (
    <p className="field-error" role="alert">
      The camera is not available. Allow camera access in your browser, or type the ID.
    </p>
  ) : (
    <div id={id} className="scanner" />
  );
}
