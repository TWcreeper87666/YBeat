export interface Note { a: number; b: number; midi: number; voiced?: boolean }

export const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);
export const midiName = (m: number) => {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const n = Math.round(m);
  return `${names[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Suppress isolated octave errors while keeping longer slides and vibrato. */
export function stabilizePitch(f0: Float32Array, hop: number, sr: number): Float32Array {
  const midi = Array.from(f0, (hz) => hz > 0 ? hzToMidi(hz) : 0);
  const out = new Float32Array(f0.length);
  for (let i = 0; i < midi.length; i++) {
    if (!midi[i]) continue;
    const nearby = midi.slice(Math.max(0, i - 2), Math.min(midi.length, i + 3)).filter(Boolean);
    const m = nearby.length >= 3 && Math.abs(midi[i] - median(nearby)) > 3 ? median(nearby) : midi[i];
    out[i] = 440 * 2 ** ((m - 69) / 12);
  }
  const gap = Math.ceil(0.025 * sr / hop);
  for (let i = 0; i < out.length;) {
    if (out[i]) { i++; continue; }
    let j = i;
    while (j < out.length && !out[j]) j++;
    if (i > 0 && j < out.length && j - i <= gap && Math.abs(hzToMidi(out[i - 1]) - hzToMidi(out[j])) < 3.5)
      for (let k = i; k < j; k++) out[k] = out[i - 1] + (out[j] - out[i - 1]) * (k - i + 1) / (j - i + 1);
    i = j;
  }
  const smooth = out.slice();
  for (let i = 0; i < out.length; i++) {
    if (!out[i]) continue;
    const center = hzToMidi(out[i]);
    let sum = center * 2, weight = 2;
    for (const j of [i - 1, i + 1]) if (j >= 0 && j < out.length && out[j]) {
      const m = hzToMidi(out[j]);
      if (Math.abs(m - center) < 2.5) { sum += m; weight++; }
    }
    smooth[i] = 440 * 2 ** ((sum / weight - 69) / 12);
  }
  return smooth;
}

/** Frame energy and consonant attacks, calculated on the analysis worker. */
export function speechFeatures(mono: Float32Array, hop: number, frames: number) {
  const energy = new Float32Array(frames), rough = new Float32Array(frames), onset = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const a = i * hop, b = Math.min(mono.length, a + hop);
    let power = 0, change = 0;
    for (let j = a; j < b; j++) {
      const v = mono[j];
      power += v * v;
      if (j > 0) change += Math.abs(v - mono[j - 1]);
    }
    const n = Math.max(1, b - a);
    energy[i] = Math.sqrt(power / n);
    rough[i] = change / n;
  }
  for (let i = 1; i < frames; i++) {
    let avg = 0, n = 0;
    for (let j = Math.max(0, i - 12); j < i - 2; j++) { avg += rough[j]; n++; }
    onset[i] = n && avg > 1e-6 ? rough[i] / (avg / n) : 0;
  }
  return { energy, onset };
}

/** Combine voiced pitch, energy valleys and consonant attacks into syllable-sized notes. */
export function detectNotes(f0: Float32Array, hop: number, sr: number, energy?: Float32Array, onset?: Float32Array): Note[] {
  if (!f0.length || hop <= 0 || sr <= 0) return [];
  const dt = hop / sr, n = f0.length;
  const raw = Array.from(f0, (hz) => hz > 0 && Number.isFinite(hz) ? hzToMidi(hz) : 0);
  for (let i = 1, prev = raw[0]; i < n; i++) {
    if (!raw[i]) continue;
    if (prev) for (const k of [12, -12, 24, -24]) if (Math.abs(raw[i] - prev - k) < 1.5) { raw[i] -= k; break; }
    prev = raw[i];
  }
  const filled = [...raw], gap = Math.ceil(0.045 / dt);
  for (let i = 0; i < n;) {
    if (raw[i]) { i++; continue; }
    let j = i;
    while (j < n && !raw[j]) j++;
    if (i > 0 && j < n && j - i <= gap && Math.abs(raw[i - 1] - raw[j]) < 5)
      for (let k = i; k < j; k++) filled[k] = raw[i - 1] + (raw[j] - raw[i - 1]) * (k - i + 1) / (j - i + 1);
    i = j;
  }
  const smooth = filled.map((v, i) => v ? median(filled.slice(Math.max(0, i - 2), Math.min(n, i + 3)).filter(Boolean)) : 0);
  let peak = 0;
  if (energy) for (const v of energy) peak = Math.max(peak, v);
  const gate = Math.max(0.0003, peak * 0.07);
  const active = smooth.map((v, i) => !!v || !!energy && (energy[i] ?? 0) > gate);
  const bridge = Math.ceil(0.035 / dt);
  for (let i = 0; i < n;) {
    if (active[i]) { i++; continue; }
    let j = i;
    while (j < n && !active[j]) j++;
    if (i > 0 && j < n && j - i <= bridge) active.fill(true, i, j);
    i = j;
  }
  const notes: Note[] = [];
  const minNote = Math.ceil(0.075 / dt), maxNote = Math.ceil(0.48 / dt);
  const voiced = smooth.filter(Boolean);
  const fallback = voiced.length ? median(voiced) : 60;
  const emit = (a: number, b: number) => {
    if (b - a < Math.ceil(0.055 / dt)) return;
    const values = smooth.slice(a, b).filter(Boolean);
    const nearby = smooth.slice(Math.max(0, a - Math.ceil(0.12 / dt)), Math.min(n, b + Math.ceil(0.12 / dt))).filter(Boolean);
    notes.push({ a: a * dt, b: b * dt, midi: values.length ? median(values) : nearby.length ? median(nearby) : fallback, voiced: values.length >= (b - a) * 0.1 });
  };
  const valley = (i: number, start: number, end: number) => {
    if (!energy) return false;
    const side = Math.max(1, Math.round(0.07 / dt));
    const prev = Math.max(...energy.subarray(Math.max(start, i - side), i));
    const next = Math.max(...energy.subarray(i + 1, Math.min(end, i + side + 1)));
    const e = energy[i] ?? 0;
    return prev > gate && next > gate && e < 0.55 * Math.min(prev, next)
      && e <= (energy[i - 1] ?? e) && e <= (energy[i + 1] ?? e);
  };
  const pitchJump = (i: number, start: number, end: number) => {
    const half = Math.max(2, Math.round(0.03 / dt));
    const left = smooth.slice(Math.max(start, i - half), i).filter(Boolean);
    const right = smooth.slice(i, Math.min(end, i + half)).filter(Boolean);
    return left.length >= 2 && right.length >= 2 && Math.abs(median(left) - median(right)) > 1.7;
  };
  for (let i = 0; i < n;) {
    if (!active[i]) { i++; continue; }
    const start = i;
    while (i < n && active[i]) i++;
    const end = i;
    let noteStart = start;
    for (let j = start + minNote; j < end - minNote; j++) {
      if (j - noteStart < minNote) continue;
      const split = pitchJump(j, noteStart, end) || valley(j, noteStart, end)
        || !!onset && onset[j] > 2.2 && j - noteStart > Math.ceil(0.12 / dt);
      if (split) { emit(noteStart, j); noteStart = j; j += minNote - 1; continue; }
      if (j - noteStart >= maxNote) {
        let cut = noteStart + minNote;
        if (energy) { for (let k = cut + 1; k <= j; k++) if (energy[k] < energy[cut]) cut = k; }
        else cut = j;
        emit(noteStart, cut); noteStart = cut; j = cut + minNote - 1;
      }
    }
    emit(noteStart, end);
  }
  return notes;
}
