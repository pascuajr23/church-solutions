/** Short, quiet tones made in the browser, one per outcome, so staff know what a scan did without looking. */
export type Sound = 'in' | 'again' | 'error' | 'out' | 'refused';

// [frequency Hz, start s, length s]; sine sounds soft, triangle a little rougher for refusals.
const TONES: Record<Sound, { wave: OscillatorType; notes: [number, number, number][] }> = {
  in: {
    wave: 'sine',
    notes: [
      [880, 0, 0.12],
      [1318.5, 0.1, 0.22],
    ],
  }, // rising: done
  again: {
    wave: 'sine',
    notes: [
      [987.8, 0, 0.1],
      [987.8, 0.16, 0.1],
    ],
  }, // two same: seen already
  out: {
    wave: 'sine',
    notes: [
      [1318.5, 0, 0.12],
      [880, 0.1, 0.24],
    ],
  }, // falling: goodbye
  refused: {
    wave: 'triangle',
    notes: [
      [220, 0, 0.14],
      [220, 0.2, 0.14],
    ],
  }, // low twice: not allowed
  error: {
    wave: 'triangle',
    notes: [
      [330, 0, 0.16],
      [247, 0.14, 0.26],
    ],
  }, // low falling: see someone
};

let ctx: AudioContext | undefined;
const context = () => (ctx ??= new AudioContext());
// Browsers start audio muted until a tap; the first tap anywhere unlocks it for scans later.
if (typeof document !== 'undefined')
  document.addEventListener('pointerdown', () => void context().resume(), { once: true, capture: true });

export function play(sound: Sound) {
  try {
    const audio = context();
    void audio.resume();
    const { wave, notes } = TONES[sound];
    for (const [freq, start, length] of notes) {
      const at = audio.currentTime + start;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = wave;
      osc.frequency.value = freq;
      // Fade in and out so it never clicks.
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.08, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      osc.connect(gain).connect(audio.destination);
      osc.start(at);
      osc.stop(at + length + 0.02);
    }
  } catch {
    // No audio on this device: the screen still says it all.
  }
}

/** Which tone a refused check-in gets: seen already, not allowed to take a child, or anything else. */
export const soundFor = (code: string): Sound =>
  code === 'DUPLICATE_CHECKIN'
    ? 'again'
    : code === 'NOT_A_PICKUP' || code === 'SCAN_REQUIRED'
      ? 'refused'
      : 'error';
