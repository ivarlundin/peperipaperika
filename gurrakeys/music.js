/** Shared music constants and note-name helpers for Gurrakeys. */

export const PPQ = 480;

export const KEYS = [
  { id: "C", label: "C major", fifths: 0, minor: false },
  { id: "G", label: "G major", fifths: 1, minor: false },
  { id: "D", label: "D major", fifths: 2, minor: false },
  { id: "A", label: "A major", fifths: 3, minor: false },
  { id: "E", label: "E major", fifths: 4, minor: false },
  { id: "B", label: "B major", fifths: 5, minor: false },
  { id: "F#", label: "F♯ major", fifths: 6, minor: false },
  { id: "C#", label: "C♯ major", fifths: 7, minor: false },
  { id: "F", label: "F major", fifths: -1, minor: false },
  { id: "Bb", label: "B♭ major", fifths: -2, minor: false },
  { id: "Eb", label: "E♭ major", fifths: -3, minor: false },
  { id: "Ab", label: "A♭ major", fifths: -4, minor: false },
  { id: "Db", label: "D♭ major", fifths: -5, minor: false },
  { id: "Gb", label: "G♭ major", fifths: -6, minor: false },
  { id: "Cb", label: "C♭ major", fifths: -7, minor: false },
  { id: "Am", label: "A minor", fifths: 0, minor: true },
  { id: "Em", label: "E minor", fifths: 1, minor: true },
  { id: "Bm", label: "B minor", fifths: 2, minor: true },
  { id: "F#m", label: "F♯ minor", fifths: 3, minor: true },
  { id: "C#m", label: "C♯ minor", fifths: 4, minor: true },
  { id: "G#m", label: "G♯ minor", fifths: 5, minor: true },
  { id: "D#m", label: "D♯ minor", fifths: 6, minor: true },
  { id: "A#m", label: "A♯ minor", fifths: 7, minor: true },
  { id: "Dm", label: "D minor", fifths: -1, minor: true },
  { id: "Gm", label: "G minor", fifths: -2, minor: true },
  { id: "Cm", label: "C minor", fifths: -3, minor: true },
  { id: "Fm", label: "F minor", fifths: -4, minor: true },
  { id: "Bbm", label: "B♭ minor", fifths: -5, minor: true },
  { id: "Ebm", label: "E♭ minor", fifths: -6, minor: true },
  { id: "Abm", label: "A♭ minor", fifths: -7, minor: true },
];

export const TIME_SIGNATURES = [
  "2/4",
  "3/4",
  "4/4",
  "5/4",
  "6/4",
  "3/8",
  "6/8",
  "7/8",
  "9/8",
  "12/8",
];

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export function keyById(id) {
  return KEYS.find((key) => key.id === id) || KEYS[0];
}

export function usesFlats(keyId) {
  return keyById(keyId).fifths < 0;
}

export function noteName(midi, keyId) {
  const pitch = Number(midi);
  if (!Number.isFinite(pitch)) return "?";
  const names = usesFlats(keyId) ? FLAT_NAMES : SHARP_NAMES;
  const pc = ((Math.round(pitch) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(pitch) / 12) - 1;
  return names[pc] + octave;
}

export function parseTimeSignature(value) {
  const match = String(value || "4/4").match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return { numerator: 4, denominator: 4 };
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!numerator || ![1, 2, 4, 8, 16].includes(denominator)) {
    return { numerator: 4, denominator: 4 };
  }
  return { numerator, denominator };
}

export function clampTempo(value) {
  const tempo = Number(value);
  if (!Number.isFinite(tempo)) return 120;
  return Math.min(300, Math.max(30, Math.round(tempo)));
}

/** Quarter-note beats per bar, using MIDI's quarter-note tempo. */
export function quartersPerBar(timeSignature) {
  const { numerator, denominator } = parseTimeSignature(timeSignature);
  return numerator * (4 / denominator);
}

export function formatPosition(ms, tempo, timeSignature) {
  const bpm = clampTempo(tempo);
  const quarters = ms / (60000 / bpm);
  const barLength = quartersPerBar(timeSignature);
  const bar = Math.floor(quarters / barLength) + 1;
  const within = quarters - (bar - 1) * barLength;
  const { denominator } = parseTimeSignature(timeSignature);
  const beat = within * (denominator / 4) + 1;
  return bar + ":" + beat.toFixed(2);
}
