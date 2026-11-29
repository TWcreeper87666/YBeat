import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { detectNotes, hzToMidi, speechFeatures, stabilizePitch } from '../src/engine/pitchNotes';
import { detectPitch } from '../src/engine/psola';
import { readFileSync } from 'node:fs';

test('切出有聲段與直接跳音', () => {
  const sr = 1000, hop = 5;
  const f0 = new Float32Array(200);
  f0.fill(150, 0, 60);
  f0.fill(200, 80, 140);
  f0.fill(300, 140, 200);
  const notes = detectNotes(f0, hop, sr);
  assert.equal(notes.length, 3);
  for (const [i, a, b, hz] of [[0, 0, 0.3, 150], [1, 0.4, 0.7, 200], [2, 0.7, 1, 300]]) {
    assert.ok(Math.abs(notes[i].a - a) < 0.03);
    assert.ok(Math.abs(notes[i].b - b) < 0.03);
    assert.ok(Math.abs(notes[i].midi - hzToMidi(hz)) < 0.3);
  }
  assert.equal(detectNotes(new Float32Array(200), hop, sr).length, 0);
});

test('同音高的連續字依音量低谷分開，無音高的字仍有區段', () => {
  const sr = 1000, hop = 5, n = 240;
  const f0 = new Float32Array(n).fill(180);
  const energy = new Float32Array(n).fill(0.3);
  for (const center of [70, 140, 210]) for (let i = center - 5; i <= center + 5; i++) energy[i] = 0.02 + 0.28 * Math.abs(i - center) / 5;
  const notes = detectNotes(f0, hop, sr, energy);
  assert.ok(notes.length >= 3);
  assert.ok(notes.every((note) => note.b - note.a < 0.6));
  const consonant = detectNotes(new Float32Array(80), hop, sr, new Float32Array(80).fill(0.2));
  assert.ok(consonant.length > 0 && consonant.every((note) => note.voiced === false));
  const glitch = new Float32Array(20).fill(180);
  glitch[10] = 360;
  assert.ok(Math.abs(stabilizePitch(glitch, hop, sr)[10] - 180) < 1);
});

test('專案的人聲樣本能切成可編輯區段', () => {
  const wav = readFileSync('tests/fixtures/whisper/speech.wav');
  const sr = wav.readUInt32LE(24);
  const data = wav.indexOf(Buffer.from('data')) + 8;
  const mono = new Float32Array((wav.length - data) / 2);
  for (let i = 0; i < mono.length; i++) mono[i] = wav.readInt16LE(data + i * 2) / 32768;
  const track = detectPitch(mono, sr);
  const f0 = stabilizePitch(track.f0, track.hop, sr);
  const { energy, onset } = speechFeatures(mono, track.hop, f0.length);
  const notes = detectNotes(f0, track.hop, sr, energy, onset);
  assert.ok(notes.length >= 5);
  assert.ok(notes.every((n) => n.b > n.a && n.b - n.a < 0.7));
});
