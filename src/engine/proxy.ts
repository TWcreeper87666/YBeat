import { useSession } from '../sessionStore';
/**
 * 預覽代理檔：關鍵影格很稀（> 1 秒）或解析度很高的影片，在背景產生一份
 * 短邊 540px、每 0.5 秒一個關鍵影格的 H.264 副本，只給時間軸預覽 / 素材預覽用（跳轉快很多）。
 * 匯出、AI 去背、追蹤、素材分析一律用原檔。代理檔存在 IndexedDB（ybeat-proxy 資料庫），重開專案直接用。
 */
import { create } from 'zustand';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { useStore, type Media } from '../store';
import { usePrefs, type ProxyQuality } from '../prefs';
import { keyframeInfo } from './matteDecode';
import type { ProxyOut } from './proxyWorker';
import { clearProxyBlobs, deleteProxyBlob, loadProxyBlob, saveProxyBlob } from './proxyStore';


const SHORT_SIDE = 540;
/** 代理檔畫質（設定）→ 位元率 */
export const PROXY_BITRATE: Record<ProxyQuality, number> = { low: 800_000, medium: 1_500_000, high: 2_500_000 };
const bitrate = () => PROXY_BITRATE[usePrefs.getState().proxyQuality] ?? PROXY_BITRATE.medium;
const KEY_EVERY = 0.5;
/** 關鍵影格間隔超過這麼久才需要代理檔 */
const MAX_KEY_GAP = 1;

/** 代理檔的網址（素材 id → blob URL）、產生進度（0..1）、排隊等著做的素材 */
export const useProxy = create<{ urls: Record<string, string>; progress: Record<string, number>; queued: Record<string, true> }>(() => ({ urls: {}, progress: {}, queued: {} }));

/** 預覽要用的網址：有代理檔（而且設定沒關）就用代理檔 */
export function previewUrl(m: Media): string {
  if (!usePrefs.getState().proxy) return m.url;
  return useProxy.getState().urls[m.id] ?? m.url;
}

/** 這支影片要不要代理檔、用哪種方法產生：拆得開（MP4 / MOV）就看關鍵影格間隔與解析度，交給 Worker；拆不開的格式（MKV…）一律要，用播放器抓畫面 */
async function proxyKind(m: Media): Promise<'worker' | 'play' | null> {
  try {
    const info = await keyframeInfo(m.url);
    return info.maxGap > MAX_KEY_GAP || Math.min(m.width, m.height) > 1080 ? 'worker' : null;
  } catch {
    return 'play';
  }
}

// ───────────── Worker（MP4 / MOV） ─────────────

/** Worker 池：每個 Worker 一次做一支；同時做幾支看 CPU 核心數（軟體解碼 + 軟體編碼吃 CPU，多支同時做總速度跟著變快） */
const PARALLEL = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 4)));
const idle: Worker[] = [];
const workers: Worker[] = [];
const jobs = new Map<string, { worker: Worker; res: (b: Blob | null) => void; rej: (e: Error) => void; prog: (f: number) => void; watch: ReturnType<typeof setInterval>; timeout: ReturnType<typeof setTimeout> }>();
/** 這麼久沒有進度回報就當作 Worker 卡住 */
const WORKER_TIMEOUT = 2 * 60 * 1000;
function discardWorker(w: Worker, reason: string) {
  for (const [id, job] of jobs) if (job.worker === w) {
    jobs.delete(id);
    clearInterval(job.watch);
    clearTimeout(job.timeout);
    job.rej(new Error(reason));
  }
  const i = idle.indexOf(w); if (i >= 0) idle.splice(i, 1);
  const j = workers.indexOf(w); if (j >= 0) workers.splice(j, 1);
  w.terminate();
}
function takeWorker(): Worker {
  const ready = idle.pop();
  if (ready) return ready;
  const w = new Worker(new URL('./proxyWorker.ts', import.meta.url), { type: 'module' });
  w.onerror = (e) => { e.preventDefault(); discardWorker(w, 'worker error'); };
  w.onmessageerror = () => discardWorker(w, 'worker message error');
  w.onmessage = (e: MessageEvent<ProxyOut>) => {
    const d = e.data;
    const j = jobs.get(d.id);
    if (!j) return;
    if (d.type === 'progress') {
      j.prog(d.f);
      clearTimeout(j.timeout);
      j.timeout = setTimeout(() => discardWorker(w, 'worker timeout'), WORKER_TIMEOUT);
    }
    else {
      jobs.delete(d.id);
      clearInterval(j.watch);
      clearTimeout(j.timeout);
      if (d.type === 'fail' && d.err !== 'cancelled') console.warn('proxy failed', d.err);
      idle.push(w);
      j.res(d.type === 'done' ? d.blob : null);
    }
  };
  workers.push(w);
  w.postMessage({ type: 'pause', on: previewBusy() });
  return w;
}

/** 時間軸播放中：代理檔先停著（軟體解碼 + 編碼吃滿 CPU 時預覽會卡），停下來再接著做 */
const previewBusy = () => useSession.getState().playing;
function syncPause() {
  const on = previewBusy();
  for (const w of workers) w.postMessage({ type: 'pause', on });
}
function buildInWorker(m: Media, alive: () => boolean, onProgress: (f: number) => void): Promise<Blob | null> {
  const { w, h } = size(m);
  const worker = takeWorker();
  return new Promise((res, rej) => {
    // 素材被移除 / 換檔 / 關掉代理檔：叫 Worker 放棄
    const watch = setInterval(() => {
      if (!alive()) worker.postMessage({ type: 'cancel', id: m.id });
    }, 500);
    const timeout = setTimeout(() => discardWorker(worker, 'worker timeout'), WORKER_TIMEOUT);
    jobs.set(m.id, { worker, res, rej, prog: onProgress, watch, timeout });
    try { worker.postMessage({ type: 'build', id: m.id, url: m.url, w, h, bitrate: bitrate() }); }
    catch (e) { discardWorker(worker, String(e)); }
  });
}

function size(m: Media) {
  const k = Math.min(1, SHORT_SIDE / Math.max(1, Math.min(m.width, m.height)));
  const even = (x: number) => Math.max(2, Math.round((x * k) / 2) * 2);
  return { w: even(m.width), h: even(m.height) };
}

async function pickConfig(w: number, h: number, fps: number, rate = bitrate()): Promise<VideoEncoderConfig | null> {
  for (const codec of ['avc1.4d401f', 'avc1.4d4028', 'avc1.42e01f', 'avc1.640028']) {
    // 軟體編碼：這台測試機（Windows）的硬體編碼器只要同時有解碼器在跑，輸出幾格就卡住；540p 軟體編碼也夠快（每秒 100+ 格）
    const c: VideoEncoderConfig = { codec, width: w, height: h, bitrate: rate, framerate: fps, hardwareAcceleration: 'prefer-software' };
    if ((await VideoEncoder.isConfigSupported(c)).supported) return c;
  }
  return null;
}

/** 拆不開的格式：在主執行緒用播放器抓畫面、編碼（要 <video>，不能放 Worker） */
async function buildByPlay(m: Media, alive: () => boolean, onProgress: (f: number) => void): Promise<Blob | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const { w, h } = size(m);
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d')!;
  const target = new ArrayBufferTarget();
  let muxer: Muxer<ArrayBufferTarget> | null = null;
  let enc: VideoEncoder | null = null;
  let encError: Error | null = null;
  let lastKey = -Infinity;
  let fps = 30;
  const setup = async (rate: number) => {
    fps = Math.max(1, Math.min(120, Math.round(rate)));
    const cfg = await pickConfig(w, h, fps);
    if (!cfg) throw new Error('no encoder');
    muxer = new Muxer({ target, video: { codec: 'avc', width: w, height: h, frameRate: fps }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
    enc = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          const d = chunk.duration && chunk.duration > 0 ? chunk.duration : Math.round(1e6 / fps);
          muxer!.addVideoChunkRaw(data, chunk.type, chunk.timestamp, d, meta);
        } catch (e) {
          encError = e instanceof Error ? e : new Error(String(e));
        }
      },
      error: (e) => (encError = e),
    });
    enc.configure(cfg);
  };
  let first = true;
  const encode = async (pts: number, src: CanvasImageSource, dur: number) => {
    if (first) { first = false; pts = 0; } // MP4 從 0 開始
    g.drawImage(src, 0, 0, w, h);
    const f = new VideoFrame(canvas, { timestamp: Math.round(pts * 1e6), duration: Math.round(dur * 1e6) });
    const key = pts - lastKey >= KEY_EVERY - 1e-3;
    if (key) lastKey = pts;
    enc!.encode(f, { keyFrame: key });
    f.close();
    for (let k = 0; enc!.encodeQueueSize > 30 && !encError && k < 50; k++) await new Promise<void>((r) => { enc!.addEventListener('dequeue', () => r(), { once: true }); setTimeout(r, 20); });
    if (encError) throw encError;
  };
  try {
    await buildByPlayback(m, alive, onProgress, setup, encode);
    if (!alive() || !enc || !muxer) return null;
    await (enc as VideoEncoder).flush();
    if (encError) throw encError;
    (muxer as Muxer<ArrayBufferTarget>).finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    const e = enc as VideoEncoder | null;
    if (e && e.state !== 'closed') e.close();
  }
}

type RvfcVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number };

/** 拆不開的格式（MKV…）：用播放器 2 倍速播一遍，每次畫面更新抓一格（60Hz 畫面 ≈ 30 fps 的代理檔） */
async function buildByPlayback(
  m: Media, alive: () => boolean, onProgress: (f: number) => void,
  setup: (fps: number) => Promise<void>, encode: (pts: number, src: CanvasImageSource, dur: number) => Promise<void>,
) {
  const v = document.createElement('video') as RvfcVideo;
  if (!v.requestVideoFrameCallback) throw new Error('no rVFC');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = m.url;
  let watch: ReturnType<typeof setInterval> | undefined;
  try {
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error('load failed'));
    });
    await setup(30);
    const dur = v.duration || m.duration;
    let last = -1;
    let busy: Promise<void> = Promise.resolve();
    await new Promise<void>((res, rej) => {
      const tick = (_n: number, meta: { mediaTime: number }) => {
        if (!alive()) return res();
        const t = meta.mediaTime;
        if (t > last + 1e-3) {
          const step = last < 0 ? 1 / 30 : t - last;
          last = t;
          busy = busy.then(() => encode(t, v, step)).catch(rej);
          onProgress(Math.min(1, t / dur));
        }
        if (v.ended) return void busy.then(res, rej);
        v.requestVideoFrameCallback!(tick);
      };
      v.onended = () => void busy.then(res, rej);
      v.requestVideoFrameCallback!(tick);
      v.playbackRate = 2;
      // 時間軸播放中先停；被暫停（例如瀏覽器省電）就接著播；素材被移除就放棄
      watch = setInterval(() => {
        if (!alive()) return res();
        if (previewBusy()) { if (!v.paused) v.pause(); }
        else if (v.paused && !v.ended) void v.play().catch(() => {});
      }, 500);
      void v.play().catch(rej);
    });
    await busy;
  } finally {
    clearInterval(watch);
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
}

// ───────────── 排程：先檢查要不要做，再同時最多 PARALLEL 支 ─────────────

/** 已經判斷過不需要代理檔的素材 */
const skip = new Set<string>();
/** 檢查過、要做代理檔的素材 → 用哪種方法 */
const kinds = new Map<string, 'worker' | 'play'>();
const running = new Set<string>();
let classifying = false;

const candidates = () => {
  const urls = useProxy.getState().urls;
  return useStore.getState().media.filter((m) => m.kind === 'video' && !m.missing && !m.color && !m.hidden && !urls[m.id] && !skip.has(m.id) && !running.has(m.id));
};

/** 排隊中的素材（素材卡片顯示等待的斜紋） */
function publishQueue() {
  const ids = usePrefs.getState().proxy ? candidates().filter((m) => kinds.has(m.id)).map((m) => m.id) : [];
  const cur = useProxy.getState().queued;
  if (ids.length === Object.keys(cur).length && ids.every((id) => cur[id])) return;
  useProxy.setState({ queued: Object.fromEntries(ids.map((id) => [id, true as const])) });
}

/** 一支一支檢查還沒看過的素材：存過的直接載入；不需要的記到 skip；需要的記下方法 */
async function classify() {
  if (classifying) return;
  classifying = true;
  try {
    for (;;) {
      if (!usePrefs.getState().proxy) return;
      const m = candidates().find((x) => !kinds.has(x.id));
      if (!m) return;
      const id = m.id, url = m.url;
      const saved = await loadProxyBlob(id).catch(() => undefined);
      const same = () => useStore.getState().media.some((x) => x.id === id && x.url === url);
      if (!same()) continue;
      if (saved) {
        useProxy.setState((p) => ({ urls: { ...p.urls, [id]: URL.createObjectURL(saved) } }));
      } else {
        const kind = await proxyKind(m);
        if (!same()) continue;
        if (kind) kinds.set(id, kind);
        else skip.add(id);
      }
      publishQueue();
      pump();
    }
  } finally {
    classifying = false;
    publishQueue();
  }
}

function pump() {
  publishQueue();
  if (!usePrefs.getState().proxy) return;
  void classify();
  while (running.size < PARALLEL) {
    const todo = candidates().filter((m) => kinds.has(m.id));
    if (!todo.length) return;
    // 時間軸上用到的先做
    const used = new Set(useStore.getState().clips.map((c) => c.mediaId));
    const next = todo.find((m) => used.has(m.id)) ?? todo[0];
    running.add(next.id);
    publishQueue();
    void one(next, kinds.get(next.id)!).finally(() => {
      running.delete(next.id);
      setTimeout(pump, 0);
    });
  }
}

async function one(next: Media, kind: 'worker' | 'play') {
  const id = next.id, url = next.url;
  const q = usePrefs.getState().proxyQuality;
  const alive = () => useStore.getState().media.some((m) => m.id === id && m.url === url) && usePrefs.getState().proxy && usePrefs.getState().proxyQuality === q;
  const setProg = (f: number | null) => useProxy.setState((p) => {
    const progress = { ...p.progress };
    if (f === null) delete progress[id];
    else progress[id] = f;
    return { progress };
  });
  try {
    setProg(0);
    const blob = kind === 'worker' ? await buildInWorker(next, alive, (f) => setProg(f)) : await buildByPlay(next, alive, (f) => setProg(f));
    if (blob && alive()) {
      await saveProxyBlob(id, blob).catch(() => {});
      useProxy.setState((p) => ({ urls: { ...p.urls, [id]: URL.createObjectURL(blob) } }));
    } else if (alive()) skip.add(id); // 被取消的（關掉、換畫質、素材換檔）之後還要再做
  } catch (e) {
    console.warn('proxy failed', next.name, e);
    skip.add(id);
  } finally {
    setProg(null);
  }
}

/** 素材移除 / 換檔：放掉代理檔 */
function prune() {
  const media = useStore.getState().media;
  const live = new Map(media.map((m) => [m.id, m.url]));
  const { urls } = useProxy.getState();
  let changed = false;
  const next: Record<string, string> = {};
  for (const [id, u] of Object.entries(urls)) {
    if (live.has(id)) next[id] = u;
    else {
      URL.revokeObjectURL(u);
      void deleteProxyBlob(id);
      changed = true;
    }
  }
  if (changed) useProxy.setState({ urls: next });
}

let urlOf = new Map<string, string>();
/** 開始在背景產生 / 載入代理檔（App 啟動時呼叫一次） */
export function startProxies() {
  const check = () => {
    const media = useStore.getState().media;
    // 素材換了檔（重新連結 / 替換）：舊的代理檔作廢
    for (const m of media) {
      const old = urlOf.get(m.id);
      if (old !== undefined && old !== m.url) {
        const u = useProxy.getState().urls[m.id];
        if (u) URL.revokeObjectURL(u);
        useProxy.setState((p) => { const urls = { ...p.urls }; delete urls[m.id]; return { urls }; });
        void deleteProxyBlob(m.id);
        skip.delete(m.id);
        kinds.delete(m.id);
      }
    }
    urlOf = new Map(media.map((m) => [m.id, m.url]));
    prune();
    pump();
  };
  useStore.subscribe((s, p) => {
    if (s.media !== p.media) check();
  });
  useSession.subscribe((s, p) => { if (s.playing !== p.playing) syncPause(); });
  usePrefs.subscribe((s, p) => { if (s.proxy !== p.proxy) check(); });
  // 換畫質：停一下（設定視窗裡可能連點、取消會還原）再把代理檔全部重做
  let built = usePrefs.getState().proxyQuality;
  let timer: ReturnType<typeof setTimeout> | undefined;
  usePrefs.subscribe((s, p) => {
    if (s.proxyQuality === p.proxyQuality) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const q = usePrefs.getState().proxyQuality;
      if (q === built) return;
      built = q;
      for (const u of Object.values(useProxy.getState().urls)) URL.revokeObjectURL(u);
      useProxy.setState({ urls: {} });
      skip.clear();
      void clearProxyBlobs().finally(pump);
    }, 1500);
  });
  check();
}
