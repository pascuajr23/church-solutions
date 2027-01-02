import { useEffect, useId, useRef, useState } from 'react';

/** Reads QR and Code 128 with the camera. The same code is ignored for 3 seconds, so one card gives one scan. */
export function Scanner({
  onScan,
  unavailable = 'The camera is not available. Allow camera access in your browser, or type the ID.',
  facing = 'environment',
}: {
  onScan: (text: string, isQr: boolean) => void;
  unavailable?: string;
  /** user: the screen's own camera, for a tablet or laptop people scan themselves at. */
  facing?: 'environment' | 'user';
}) {
  const id = 'scan' + useId().replace(/\W/g, '');
  const [problem, setProblem] = useState(false);
  const latest = useRef(onScan);
  latest.current = onScan;
  // A laptop's webcam faces the user and a phone has several, so the chosen one is remembered on this device.
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [camera, setCamera] = useState(() => localStorage.getItem('camera') ?? '');
  const prevStop = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let stopped = false;
    let stop: () => Promise<unknown> = () => Promise.resolve();
    const last = { text: '', at: 0 };
    setProblem(false);
    void (async () => {
      // Wait for any previous camera stream to close before opening the next one.
      await prevStop.current.catch(() => {});
      if (stopped) return;
      const { Html5Qrcode, Html5QrcodeSupportedFormats: Formats } = await import('html5-qrcode');
      if (stopped) return;
      const reader = new Html5Qrcode(id, {
        formatsToSupport: [Formats.QR_CODE, Formats.CODE_128],
        verbose: false,
        // The phone's own barcode reader where it has one (most Android phones): faster, and fine in dim rooms.
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      });
      const running = reader.start(
        camera ? { deviceId: { exact: camera } } : { facingMode: facing },
        {
          fps: 10,
          // Square: it fits a phone screen below the header, whichever way the camera's picture comes.
          aspectRatio: 1,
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
      stop = () => running.then(() => reader.stop()).catch(() => {});
      if (stopped) {
        prevStop.current = stop();
        return;
      }
      try {
        await running;
      } catch (error) {
        // A remembered camera can be gone, or get a new ID after an update: start again with the back camera.
        if (camera && !stopped) {
          localStorage.removeItem('camera');
          return setCamera('');
        }
        throw error;
      }
      // Only listed, never opened: asking for a camera again here cuts the picture off on iPhones and many Android phones.
      // Their names are readable now that access is given.
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (!stopped)
        setCameras(
          devices
            .filter((d) => d.kind === 'videoinput' && d.deviceId)
            .map((d) => ({ id: d.deviceId, label: d.label })),
        );
    })().catch(() => !stopped && setProblem(true));
    return () => {
      stopped = true;
      prevStop.current = stop();
    };
  }, [id, camera, facing]);

  return problem ? (
    <p className="field-error" role="alert">
      {unavailable}
    </p>
  ) : (
    <>
      {/* The screen's own camera is shown mirrored, so a card moves the way the hand holding it does. */}
      <div key={camera} id={id} className={facing === 'user' ? 'scanner mirror' : 'scanner'} />
      {cameras.length > 1 && (
        <label className="camera-pick">
          Camera
          <select
            value={camera}
            onChange={(e) => {
              localStorage.setItem('camera', e.target.value);
              setCamera(e.target.value);
            }}
          >
            <option value="">{facing === 'user' ? 'Front camera' : 'Back camera'}</option>
            {cameras.map((c, i) => (
              <option key={c.id} value={c.id}>
                {c.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

/** Finds the QR code in a photo or screenshot, without sending the picture anywhere. Null when there is none. */
export async function readPicture(file: File): Promise<string | null> {
  const { Html5Qrcode, Html5QrcodeSupportedFormats: Formats } = await import('html5-qrcode');
  const photo = await createImageBitmap(file);
  // The library draws into an element of the page, so it gets one that nobody sees.
  const holder = Object.assign(document.createElement('div'), {
    id: `read-picture-${crypto.randomUUID()}`,
    hidden: true,
  });
  document.body.append(holder);
  try {
    const reader = new Html5Qrcode(holder.id, { formatsToSupport: [Formats.QR_CODE], verbose: false });
    // A code can be too small in one size and too noisy in another.
    for (const longest of [1000, 1800, 600, 2800]) {
      const scale = Math.min(1, longest / Math.max(photo.width, photo.height));
      const canvas = Object.assign(document.createElement('canvas'), {
        width: Math.round(photo.width * scale),
        height: Math.round(photo.height * scale),
      });
      const g = canvas.getContext('2d')!;
      // A see-through screenshot would otherwise turn black.
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(photo, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
      const text = blob && (await reader.scanFile(new File([blob], 'id.png'), false).catch(() => null));
      if (text) return text;
    }
    return null;
  } finally {
    holder.remove();
    photo.close();
  }
}
