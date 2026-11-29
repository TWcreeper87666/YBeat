import { detectPitch, pitchMarks, type PitchMark } from './psola';
import { detectNotes, speechFeatures, stabilizePitch, type Note } from './pitchNotes';

export type PitchRequest = { id: number; mono: Float32Array; sr: number };
export type PitchResponse = { id: number; f0: Float32Array; hop: number; marks: PitchMark[]; notes: Note[] };

self.onmessage = (event: MessageEvent<PitchRequest>) => {
  const { id, mono, sr } = event.data;
  const track = detectPitch(mono, sr);
  const f0 = stabilizePitch(track.f0, track.hop, sr), hop = track.hop;
  const { energy, onset } = speechFeatures(mono, hop, f0.length);
  const marks = pitchMarks(mono, sr, { f0, hop });
  const notes = detectNotes(f0, hop, sr, energy, onset);
  (self as unknown as Worker).postMessage({ id, f0, hop, marks, notes } satisfies PitchResponse, [f0.buffer]);
};
