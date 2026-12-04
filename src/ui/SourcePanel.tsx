import { peaksOf, useMediaCache } from '../engine/mediaCache';
import { useSession } from '../sessionStore';
import React, { useEffect, useRef, useState } from 'react';
import { useMonitor } from '../engine/audio';
import { create } from 'zustand';
import { Pause, Play, X } from 'lucide-react';
import { mediaUsable, useStore, type Media } from '../store';
import { $t } from '../i18n';
import { holdScrubFor, scrubFrame, warmScrub } from '../engine/scrubCache';
import { tc } from '../engine/rulerTicks';
import type { Crop } from '../engine/transform';
import { useDock } from './Dock';
import { stopPreviewFx, useEditorWindow, usePreviewFx } from './uiStore';
import { useTakeScope } from './takeScope';

/**
 * 素材庫試看（顯示在「預覽」面板裡，跟特效 / 轉場試看一樣）：
 * mediaId = 素材分頁點的素材、color = 色板分頁點的顏色（兩者只會有一個）
 * inspect：屬性面板顯示這個素材的資訊（從素材庫點開時；之後在時間軸選了別的就換回去）
 */
/** crop = 顯示裁切框（唯讀，自動剪輯的片段）；autoplay = 打開就播；pauseN 變了 = 暫停 */
export const useSource = create<{ mediaId: string | null; color: string | null; open: boolean; inspect: boolean; range: [number, number] | null; label: string | null; crop: Crop | null; autoplay: boolean; pauseN: number }>(() => ({ mediaId: null, color: null, open: false, inspect: false, range: null, label: null, crop: null, autoplay: true, pauseN: 0 }));

/** 在「預覽」面板試看素材；range = 只循環播這一段（自動剪輯的片段）、label = 顯示的名稱 */
export function openSource(mediaId: string, range: [number, number] | null = null, label: string | null = null, o: { crop?: Crop | null; autoplay?: boolean } = {}) {
  stopPreviewFx();
  useSource.setState({ mediaId, color: null, open: true, inspect: !range, range, label, crop: o.crop ?? null, autoplay: o.autoplay ?? true });
  useDock.getState().activatePanel('preview', true);
}
/** 在「預覽」面板試看顏色 */
export function openColor(color: string) {
  stopPreviewFx();
  useSource.setState({ mediaId: null, color, open: true, inspect: false, range: null, label: null, crop: null });
  useDock.getState().activatePanel('preview', true);
}

/** 暫停預覽：時間軸播放、素材試看都停 */
export function pausePreviews() {
  if (useSession.getState().playing) useSession.getState().setPlaying(false);
  useSource.setState((s) => ({ pauseN: s.pauseN + 1 }));
}

/** 回到時間軸的預覽畫面 */
export const closeSource = () => useSource.getState().open && useSource.setState({ open: false });

// 特效試看、時間軸播放 / 移動播放頭、打開編輯視窗 → 回到時間軸的預覽畫面
usePreviewFx.subscribe((s, p) => {
  if ((s.fx && !p.fx) || (s.text && !p.text)) closeSource();
});
useSession.subscribe((s, p) => {
  if ((s.playing && !p.playing) || s.time !== p.time) closeSource();
});
useTakeScope.subscribe((s, p) => {
  if (s.time !== p.time && s.id === p.id) closeSource();
});
useSession.subscribe((s, p) => {
  if (s.selection && s.selection !== p.selection && useSource.getState().inspect) useSource.setState({ inspect: false });
});
useEditorWindow.subscribe((s, p) => {
  if (s.open && !p.open) closeSource();
});

/** 結束素材庫的所有試看（特效 / 轉場 / 組合 / 文字 / 素材 / 顏色） */
export function stopLibraryPreview() {
  stopPreviewFx();
  closeSource();
}
// 時間軸上多了東西（放上 / 插入 / 貼上…）：試看的東西已經用上了，結束試看
useStore.subscribe((s, p) => {
  if (s.clips.length + s.effects.length + s.audios.length > p.clips.length + p.effects.length + p.audios.length) stopLibraryPreview();
});

const fmt = (t: number) => tc(t);

/** 預覽面板裡的素材 / 顏色試看（沒有打開時回傳 null） */
export function SourceOverlay() {
  const open = useSource((s) => s.open);
  const id = useSource((s) => s.mediaId);
  const color = useSource((s) => s.color);
  const media = useStore((s) => s.media.find((m) => m.id === id));
  const range = useSource((s) => s.range);
  const label = useSource((s) => s.label);
  const crop = useSource((s) => s.crop);
  if (!open) return null;
  if (color) return <ColorView color={color} />;
  if (!media || !mediaUsable(media)) return null;
  return <SourceView key={`${media.id}:${range?.join('-') ?? ''}`} media={media} range={range} label={label} crop={crop} />;
}

/** 試看標籤：跟特效試看的一樣 */
function TrialLabel({ name }: { name: string }) {
  return (
    <div className="fx-preview-label">
      {$t('預覽：')}{name}
      <button onClick={closeSource} title={$t('結束預覽 (Esc)')}><X size={12} /></button>
    </div>
  );
}

function ColorView({ color }: { color: string }) {
  const format = useStore((s) => s.format);
  return (
    <div className="source-panel">
      <div className="source-view">
        <TrialLabel name={color.toUpperCase()} />
        <svg className="src-color" viewBox={`0 0 ${format.w} ${format.h}`}><rect width={format.w} height={format.h} rx={Math.min(format.w, format.h) * 0.02} fill={color} /></svg>
      </div>
    </div>
  );
}

// ───────────────────────── 素材 ─────────────────────────

type Keys = { toggle(): void };
/** 滑鼠目前在哪個素材預覽上（給全域快捷鍵用） */
let activeKeys: React.MutableRefObject<Keys | null> | null = null;

/** 目前打開的素材預覽（只會有一個） */
let openKeys: React.MutableRefObject<Keys | null> | null = null;

/** App 的快捷鍵先問這裡：滑鼠在素材預覽上、或在素材分頁上而且素材預覽開著時，Space 給它用 */
export function sourceHotkey(e: KeyboardEvent): boolean {
  const k = activeKeys?.current ?? (useSource.getState().open && document.querySelector('.media-panel:hover') ? openKeys?.current : null);
  if (!k || e.ctrlKey || e.metaKey || e.altKey || e.key !== ' ') return false;
  k.toggle();
  e.preventDefault();
  return true;
}

function SourceView({ media, range, label, crop }: { media: Media; range: [number, number] | null; label: string | null; crop: Crop | null }) {
  const keys = useRef<Keys | null>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<{ w: number; h: number } | null>(null);
  const [videoDim, setVideoDim] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const pw = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const ph = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      setStage({ w: Math.max(0, el.clientWidth - pw), h: Math.max(0, el.clientHeight - ph) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 預覽音量也套用在素材預覽
  const level = useMonitor((m) => (m.muted ? 0 : m.volume));
  useEffect(() => {
    if (ref.current) ref.current.volume = level;
  }, [level, media.id]);
  const barRef = useRef<HTMLDivElement>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timed = media.kind !== 'image';
  const dur = timed ? media.duration : 0;

  /**
   * 拖曳中的跳轉：上一次 seek 還沒完成就先記著，完成後再跳到最新位置
   * （每格都 seek 的話瀏覽器會一直中斷前一次，結果一張畫面都出不來）
   */
  const target = useRef<number | null>(null);
  const scrubbing = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const onSeeked = () => {
      const want = target.current;
      if (want !== null && Math.abs(el.currentTime - want) > 0.03) el.currentTime = want;
      else target.current = null;
    };
    el.addEventListener('seeked', onSeeked);
    const tick = () => {
      // 片段：只循環播範圍內
      if (range && !el.paused && target.current === null && (el.currentTime >= range[1] - 0.01 || el.currentTime < range[0] - 0.05)) el.currentTime = range[0];
      if (target.current === null) setT((x) => (Math.abs(x - el.currentTime) > 1 / 60 ? el.currentTime : x));
      // 拖曳中、精準畫面還沒出來 → 先畫快取的小張影格
      const ov = overlay.current;
      if (ov && media.kind === 'video') {
        const want = target.current;
        const stale = want !== null && (el.seeking || Math.abs(el.currentTime - want) > 0.08);
        // 拖曳中、或放開後 seek 還沒完成：蓋著快取影格；附近還沒抽好就留著上一張（不要閃回舊畫面）
        const bm = stale ? scrubFrame(media, want!) : null;
        if (bm) {
          if (ov.width !== bm.width || ov.height !== bm.height) {
            ov.width = bm.width;
            ov.height = bm.height;
          }
          const g = ov.getContext('2d')!;
          g.setTransform(1, 0, 0, -1, 0, bm.height); // 快取影格是上下翻轉存的（給 WebGL 用）
          g.drawImage(bm, 0, 0);
          ov.style.display = 'block';
        } else if (!stale) ov.style.display = 'none';
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // 播放中不在背景抽拖曳用的影格（解碼器給播放用）
    const on = () => { setPlaying(!el.paused); holdScrubFor(el, !el.paused); };
    el.addEventListener('play', on);
    el.addEventListener('pause', on);
    // 先在背景抽拖曳用的小張影格
    if (media.kind === 'video') warmScrub(media, range?.[0] ?? 0);
    // 打開就從頭（片段的開頭）循環播放
    el.currentTime = range?.[0] ?? 0;
    if (useSource.getState().autoplay) el.play().catch(() => {});
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('seeked', onSeeked);
      el.removeEventListener('play', on);
      el.removeEventListener('pause', on);
      el.pause();
      holdScrubFor(el, false);
      // 馬上放掉解碼器（等垃圾回收的話，開過很多次後會越來越卡）
      el.removeAttribute('src');
      el.load();
    };
  }, []);

  const timeAt = (x: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.min(dur, Math.max(0, ((x - r.left) / r.width) * dur));
  };
  const seek = (v: number) => {
    const el = ref.current;
    target.current = v;
    setT(v);
    if (el && !el.seeking) el.currentTime = v;
  };
  // 拖進度條：跟主預覽一樣，播放中拖曳不會停下來
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    scrubbing.current = true;
    seek(timeAt(e.clientX));
    const mv = (ev: PointerEvent) => seek(timeAt(ev.clientX));
    const up = () => {
      scrubbing.current = false;
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  // 別的地方要求暫停（例如在自動剪輯分頁改設定）
  const pauseN = useSource((s) => s.pauseN);
  useEffect(() => { if (pauseN) ref.current?.pause(); }, [pauseN]);

  const toggle = () => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };

  // 滑鼠在這個分頁上時，Space 作用在素材預覽（不是時間軸）
  keys.current = { toggle };
  useEffect(() => {
    openKeys = keys;
    return () => {
      if (activeKeys === keys) activeKeys = null;
      if (openKeys === keys) openKeys = null;
    };
  }, []);

  const pct = (v: number) => `${dur ? (v / dur) * 100 : 0}%`;
  const vw = videoDim?.w || media.width;
  const vh = videoDim?.h || media.height;
  const wrapStyle = media.kind === 'video' && stage && vw > 0 && vh > 0 ? (() => {
    const sc = Math.min(stage.w / vw, stage.h / vh);
    return { width: Math.max(1, Math.round(vw * sc)), height: Math.max(1, Math.round(vh * sc)) };
  })() : undefined;

  return (
    <div
      className="source-panel"
      onPointerEnter={() => (activeKeys = keys)}
      onPointerLeave={() => activeKeys === keys && (activeKeys = null)}
    >
      <div ref={viewRef} className="source-view">
        <TrialLabel name={label ?? media.name} />
        {media.kind === 'video' && (
          <div className="src-video-wrap" style={wrapStyle}>
            <video ref={ref} src={media.url} playsInline loop preload="auto" onClick={toggle}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth > 0 && v.videoHeight > 0) setVideoDim({ w: v.videoWidth, h: v.videoHeight });
              }} />
            <canvas ref={overlay} className="src-scrub-frame" />
            {crop && (
              <>
                <div className="crop-mask"><i style={cropRect(crop)} /></div>
                <div className="crop-box readonly" style={cropRect(crop)} />
              </>
            )}
          </div>
        )}
        {media.kind === 'image' && <img className="src-image" src={media.url} alt={media.name} />}
        {media.kind === 'audio' && (
          <>
            <audio ref={ref} src={media.url} loop preload="auto" />
            <SourceWave media={media} />
          </>
        )}
      </div>
      {timed && (
        <div className="transport-row">
          <button className="tp play" title={$t('播放 / 暫停 (Space)')} onClick={toggle}>{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
          <div className="scrub src-scrub" ref={barRef} onPointerDown={scrub}>
            <div className="scrub-track"><div className="scrub-fill" style={{ width: pct(t) }} />{range && <div className="src-range" style={{ left: pct(range[0]), width: pct(range[1] - range[0]) }} />}</div>
            <div className="scrub-thumb" style={{ left: pct(t) }} />
          </div>
          <span className="tp-time">{fmt(t)} / {fmt(dur)}</span>
        </div>
      )}
    </div>
  );
}

const cropRect = (c: Crop) => ({ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });

function SourceWave({ media }: { media: Media }) {
  const entries = useMediaCache((s) => s.entries);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const peaks = peaksOf(media);
    if (!c) return;
    if (!peaks) { c.width = c.width; return; }
    const W = 800, H = 160;
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(110, 231, 200, 0.8)';
    for (let x = 0; x < W; x++) {
      const i0 = Math.floor((x / W) * peaks.length);
      const i1 = Math.max(i0, Math.floor(((x + 1) / W) * peaks.length));
      let m = 0;
      for (let i = i0; i <= i1 && i < peaks.length; i++) m = Math.max(m, peaks[i]);
      const h = Math.max(1, m * H);
      g.fillRect(x, (H - h) / 2, 1, h);
    }
  }, [media, entries]);
  return <canvas ref={ref} className="source-wave" />;
}
