import { useEffect, useRef, useState } from 'react';

type Detector = { detect: (image: CanvasImageSource) => Promise<{ rawValue: string; format: string }[]> };

let reader: Promise<Detector> | undefined;
/** Call early (a kiosk's idle screen) so the first scan does not wait for the reader to load. */
/**
 * zxing-cpp in WebAssembly, on every device alike: iPhones have no barcode reader of their own,
 * and it reads worn, tilted or far codes that the older JavaScript reader missed. Served from this site.
 */
export function detector() {
  return (reader ??= (async () => {
    const [{ BarcodeDetector, prepareZXingModule }, { default: wasm }] = await Promise.all([
      import('barcode-detector/ponyfill'),
      import('zxing-wasm/reader/zxing_reader.wasm?url'),
    ]);
    prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm : prefix + path),
      },
    });
    return new BarcodeDetector({ formats: ['qr_code', 'code_128'] }) as Detector;
  })());
}

/** Reads QR and Code 128 with the camera. The same code is ignored for 3 seconds, so one card gives one scan. */
export function Scanner({
  onScan,
  unavailable = 'The camera is not available. Allow camera access in your browser, or type the ID.',
  facing = 'environment',
  fresh,
}: {
  onScan: (text: string, isQr: boolean) => void;
  unavailable?: string;
  /** user: the screen's own camera, for a tablet or laptop people scan themselves at. */
  facing?: 'environment' | 'user';
  /** When this changes, the card last read counts as new: the same card held up after a result reads again at once. */
  fresh?: unknown;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState(false);
  const latest = useRef(onScan);
  const last = useRef({ text: '', at: 0 });
  latest.current = onScan;
  // A laptop's webcam faces the user and a phone has several, so the chosen one is remembered on this device.
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [camera, setCamera] = useState(() => localStorage.getItem('camera') ?? '');

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    setProblem(false);
    void (async () => {
      const read = detector();
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          // HD where the camera has it: a card held far from a webcam still has the pixels.
          video: {
            ...(camera ? { deviceId: { exact: camera } } : { facingMode: facing }),
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
      } catch (error) {
        // A remembered camera can be gone, or get a new ID after an update: start again with the default one.
        if (camera && !stopped) {
          localStorage.removeItem('camera');
          return setCamera('');
        }
        throw error;
      }
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      const view = video.current!;
      view.srcObject = stream;
      await view.play();
      const track = stream.getVideoTracks()[0];
      tune(track);
      // Only listed, never opened: asking for a camera again here cuts the picture off on iPhones and many Android phones.
      void navigator.mediaDevices.enumerateDevices().then((devices) => {
        if (!stopped)
          setCameras(
            devices
              .filter((d) => d.kind === 'videoinput' && d.deviceId)
              .map((d) => ({ id: d.deviceId, label: d.label })),
          );
      });
      const found = (text: string, format: string) => {
        const now = Date.now();
        const seen = last.current;
        if (text === seen.text && now - seen.at < 3000) return void (seen.at = now);
        Object.assign(seen, { text, at: now });
        latest.current(text, format === 'qr_code');
      };
      await scan(view, await read, () => stopped, found, exposure(track));
    })().catch(() => !stopped && setProblem(true));
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera, facing]);
  useEffect(() => void Object.assign(last.current, { text: '', at: 0 }), [fresh]);

  return problem ? (
    <p className="field-error" role="alert">
      {unavailable}
    </p>
  ) : (
    <>
      {/* The screen's own camera is shown mirrored, so a card moves the way the hand holding it does. */}
      <div className={facing === 'user' ? 'scanner mirror' : 'scanner'}>
        <video ref={video} muted playsInline autoPlay />
      </div>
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

/**
 * Reads every new frame of the square the screen shows: first small, which is quick and enough for a card held near;
 * when that finds nothing, the same square at full size, for a card held far.
 */
async function scan(
  view: HTMLVideoElement,
  read: Detector,
  stopped: () => boolean,
  found: (text: string, format: string) => void,
  light: (g: CanvasRenderingContext2D, size: number) => void,
) {
  const small = document.createElement('canvas');
  const large = document.createElement('canvas');
  const gs = small.getContext('2d', { willReadFrequently: true })!;
  const gl = large.getContext('2d', { willReadFrequently: true })!;
  small.width = small.height = 480;
  let frames = 0;
  while (!stopped()) {
    await nextFrame(view);
    const { videoWidth: w, videoHeight: h } = view;
    if (!w || !h) continue;
    const side = Math.min(w, h);
    const [x, y] = [(w - side) / 2, (h - side) / 2];
    gs.drawImage(view, x, y, side, side, 0, 0, 480, 480);
    let codes = await read.detect(small).catch(() => []);
    if (!codes.length && side > 480) {
      large.width = large.height = Math.min(side, 1280);
      gl.drawImage(view, x, y, side, side, 0, 0, large.width, large.width);
      codes = await read.detect(large).catch(() => []);
    }
    if (codes[0]) found(codes[0].rawValue, codes[0].format);
    else if (++frames % 5 === 0) light(gs, 480);
  }
}

/** The next frame the camera sends, or a short wait where the browser cannot tell. */
function nextFrame(view: HTMLVideoElement) {
  return new Promise<unknown>((done) =>
    'requestVideoFrameCallback' in view ? view.requestVideoFrameCallback(done) : setTimeout(done, 30),
  );
}

type Caps = Record<string, unknown>;
const capsOf = (track: MediaStreamTrack) => (track.getCapabilities?.() ?? {}) as Caps;
const set = (track: MediaStreamTrack, key: string, value: unknown) =>
  void track.applyConstraints({ advanced: [{ [key]: value } as MediaTrackConstraintSet] }).catch(() => {});

/** Keeps refocusing, where the camera can, so a card brought near or taken far is sharp again. */
function tune(track: MediaStreamTrack) {
  if ((capsOf(track).focusMode as string[] | undefined)?.includes('continuous'))
    set(track, 'focusMode', 'continuous');
}

/**
 * A white card filling the picture washes it out: steps the exposure down, and back up in a dim room.
 * Where the camera lets it be set (most Android phones, some webcams in Chrome), else its brightness.
 */
function exposure(track: MediaStreamTrack) {
  const caps = capsOf(track);
  const key = ['exposureCompensation', 'brightness'].find((k) => caps[k]);
  if (!key) return () => {};
  const range = caps[key] as { min: number; max: number; step?: number };
  let level = (track.getSettings() as Record<string, number>)[key] ?? 0;
  return (g: CanvasRenderingContext2D, size: number) => {
    const light = brightness(g.getImageData(size / 4, size / 4, size / 2, size / 2).data);
    const step = (range.step || (range.max - range.min) / 20) * (light > 200 ? -1 : light < 70 ? 1 : 0);
    const next = Math.min(range.max, Math.max(range.min, level + step));
    if (next !== level) set(track, key, (level = next));
  };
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
  const [read, photo] = await Promise.all([detector(), createImageBitmap(file)]);
  try {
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
      const qr = (await read.detect(canvas).catch(() => [])).find((c) => c.format === 'qr_code');
      if (qr) return qr.rawValue;
    }
    return null;
  } finally {
    photo.close();
  }
}
