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
      const handle = (text: string, isQr: boolean) => {
        const now = Date.now();
        if (text === last.text && now - last.at < 3000) return void (last.at = now);
        Object.assign(last, { text, at: now });
        latest.current(text, isQr);
      };
      const running = reader.start(
        camera ? { deviceId: { exact: camera } } : { facingMode: facing },
        {
          fps: 10,
          // Square: it fits a phone screen below the header, whichever way the camera's picture comes.
          aspectRatio: 1,
          // HD where the camera has it: a card held at arm's length from a webcam needs the pixels.
          videoConstraints: {
            ...(camera ? { deviceId: { exact: camera } } : { facingMode: facing }),
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          qrbox: (w: number, h: number) => ({ width: Math.floor(w * 0.85), height: Math.floor(h * 0.7) }),
        },
        (text, result) => handle(text, result.result.format?.format === Formats.QR_CODE),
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
      const video = document.querySelector<HTMLVideoElement>(`#${id} video`);
      if (video) void sharpScan(video, () => stopped, handle, Formats);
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

type Formats = typeof import('html5-qrcode').Html5QrcodeSupportedFormats;
const quiet = { log() {}, warn() {}, logError() {}, logErrors() {} };

/**
 * A second reader beside the library's own, which only reads a screen-sized copy of the picture.
 * This one reads the middle of the camera's full picture, so a small or far card still has the pixels,
 * and keeps the camera focused and its exposure fitted to a white card.
 */
async function sharpScan(
  video: HTMLVideoElement,
  stopped: () => boolean,
  handle: (text: string, isQr: boolean) => void,
  Formats: Formats,
) {
  const { Html5QrcodeShim } = await import('html5-qrcode/esm/code-decoder.js');
  const decoder = new Html5QrcodeShim([Formats.QR_CODE, Formats.CODE_128], true, false, quiet);
  const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
  const caps = (track?.getCapabilities?.() ?? {}) as Record<string, unknown>;
  if ((caps.focusMode as string[] | undefined)?.includes('continuous'))
    void track!
      .applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
      .catch(() => {});
  // Exposure where the camera lets it be set (most Android phones, some webcams in Chrome), else brightness.
  const key = ['exposureCompensation', 'brightness'].find((k) => caps[k]) as string | undefined;
  const range = key && (caps[key] as { min: number; max: number; step?: number });
  let level = key ? ((track!.getSettings() as Record<string, number>)[key] ?? 0) : 0;
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  while (!stopped()) {
    await new Promise((done) => setTimeout(done, 100));
    const { videoWidth: w, videoHeight: h } = video;
    if (!w || !h) continue;
    // The middle square at full resolution, at most 1000 pixels, so phones without a native reader keep up.
    const side = Math.min(w, h);
    const size = Math.min(side, 1000);
    canvas.width = canvas.height = size;
    g.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
    const found = await decoder.decodeAsync(canvas).catch(() => null);
    if (found) {
      handle(found.text, found.format?.format === Formats.QR_CODE);
      continue;
    }
    if (!range) continue;
    const light = brightness(g.getImageData(size / 4, size / 4, size / 2, size / 2).data);
    // A white card fills the middle and washes out: step the exposure down; step back up in a dim room.
    const step = (range.step || (range.max - range.min) / 20) * (light > 200 ? -1 : light < 70 ? 1 : 0);
    const next = Math.min(range.max, Math.max(range.min, level + step));
    if (next !== level) {
      level = next;
      void track!
        .applyConstraints({ advanced: [{ [key!]: next } as MediaTrackConstraintSet] })
        .catch(() => {});
    }
  }
}

/** Average light of RGBA pixels, 0 to 255, from every 16th pixel. */
export function brightness(pixels: Uint8ClampedArray) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < pixels.length; i += 64, count++)
    sum += pixels[i] * 0.3 + pixels[i + 1] * 0.59 + pixels[i + 2] * 0.11;
  return count ? sum / count : 0;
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
