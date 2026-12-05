/**
 * 保持音調的變速（WSOLA：Waveform Similarity Overlap-Add）。
 * 把聲音切成重疊的小段，依速度改變「取樣的間隔」再疊回去；每段會在附近找波形最像的位置接上，
 * 所以速度改變、音調不變。純函式（只處理 Float32Array），方便測試。
 */

const FRAME = 2048; // 約 43ms，能容納低音人聲的完整週期
const HOP = FRAME / 4; // 75% 重疊，減少音節邊界的顆粒感
const TOL = 512;
const CORR_STEP = 8;
const SEARCH_STEP = 4;

let hann: Float32Array | null = null;
function hannWindow(): Float32Array {
  if (hann) return hann;
  hann = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  return hann;
}

/**
 * 把多聲道音訊以 rate 倍速播放、音調不變。
 * 回傳長度約為 input.length / rate 的各聲道資料。
 */
export function timeStretch(channels: Float32Array[], rate: number): Float32Array<ArrayBuffer>[] {
  const n = channels[0]?.length ?? 0;
  if (!n || Math.abs(rate - 1) < 1e-4) return channels.map((c) => c.slice());
  return timeStretchMapped(channels, Math.max(1, Math.round(n / rate)), (i) => i * rate);
}

/**
 * 音調不變、速度隨時間改變（速度曲線、跟拍變速、倒播）：輸出第 i 個取樣對應輸入的 sourceAt(i)（取樣單位）。
 * 對應往回走的地方，每一小段倒著讀 → 聽起來是倒播，音調一樣不變。
 */
export function timeStretchMapped(channels: Float32Array[], outLen: number, sourceAt: (outSample: number) => number): Float32Array<ArrayBuffer>[] {
  const n = channels[0]?.length ?? 0;
  if (!n) return channels.map(() => new Float32Array(outLen));
  const w = hannWindow();
  // 找最像位置只用單聲道（各聲道平均）
  const mono = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) mono[i] += c[i] / channels.length;
  const at = (i: number) => (i >= 0 && i < n ? mono[i] : 0);

  const out = channels.map(() => new Float32Array(outLen + FRAME));
  const norm = new Float32Array(outLen + FRAME);
  let prev = 0; // 上一段實際取的輸入位置
  let prevDir = 1;

  for (let k = 0; k * HOP < outLen; k++) {
    const o = k * HOP;
    // 這一段的方向：看這段頭尾對應到的輸入位置
    const s0 = sourceAt(o), s1 = sourceAt(o + FRAME);
    const dir = s1 < s0 - 1e-6 ? -1 : 1;
    const nominal = Math.round(s0);
    let pos = nominal;
    if (k > 0 && dir === prevDir) {
      // 上一段在輸入中「自然接下去」的位置，跟 nominal 附近哪裡最像
      const cont = prev + dir * HOP;
      let best = -Infinity;
      for (let d = -TOL; d <= TOL; d += SEARCH_STEP) {
        const p = nominal + d;
        if (dir > 0 ? p < 0 || p + FRAME > n + FRAME / 2 : p >= n || p - FRAME < -FRAME / 2) continue;
        let c = 0, e0 = 0, e1 = 0;
        for (let i = 0; i < FRAME; i += CORR_STEP) {
          const x = at(cont + dir * i), y = at(p + dir * i);
          c += x * y; e0 += x * x; e1 += y * y;
        }
        c /= Math.sqrt(e0 * e1) + 1e-9;
        if (c > best) {
          best = c;
          pos = p;
        }
      }
    }
    for (let ch = 0; ch < channels.length; ch++) {
      const src = channels[ch], dst = out[ch];
      for (let i = 0; i < FRAME; i++) {
        const j = pos + dir * i;
        if (j >= 0 && j < n) dst[o + i] += src[j] * w[i];
      }
    }
    for (let i = 0; i < FRAME; i++) norm[o + i] += w[i];
    prev = pos;
    prevDir = dir;
  }
  return out.map((d) => {
    const r = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) r[i] = norm[i] > 1e-3 ? d[i] / norm[i] : d[i];
    return r;
  });
}
