import { primeMediaCache } from '../src/engine/mediaCache';

/** Test waveform data lives in the runtime cache store, as it does after hydration. */
export function seedPeaks(id: string, peaks: ArrayLike<number>, peaksPerSec = 100) {
  primeMediaCache(id, { peaks: Float32Array.from(peaks), peaksPerSec });
}
