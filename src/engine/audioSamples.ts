/** Average channels over a sample range. */
export function mixToMono(buffer: AudioBuffer, from = 0, to = buffer.length): Float32Array {
  const first = Math.max(0, Math.min(buffer.length, from));
  const last = Math.max(first, Math.min(buffer.length, to));
  const mono = new Float32Array(last - first);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[first + i] / buffer.numberOfChannels;
  }
  return mono;
}

/** Resample a mono buffer with the browser's audio resampler. */
export async function resampleMono(buffer: AudioBuffer, sampleRate: number): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.max(1, Math.ceil(buffer.duration * sampleRate)), sampleRate);
  const mono = context.createBuffer(1, buffer.length, buffer.sampleRate);
  mono.getChannelData(0).set(mixToMono(buffer));
  const source = context.createBufferSource();
  source.buffer = mono;
  source.connect(context.destination);
  source.start();
  return new Float32Array((await context.startRendering()).getChannelData(0));
}
