import { useSession } from '../sessionStore';
import { $t } from '../i18n';
import { Camera, Ellipsis, PaintBucket, Minimize2, Pause, PictureInPicture2, Play, Repeat, Repeat1, SkipBack, SkipForward, StepBack, StepForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useMonitor } from '../engine/audio';
import { resnap } from './pixelSnap';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { projectDuration, useStore } from '../store';
import { useEditorScope } from './EditorWindow';
import { Preview } from './Preview';
import { toast, useLayout } from './uiStore';
import { getRenderer, makeCtx, takeCtx } from '../engine/renderer';
import { addMediaBlob } from '../engine/media';
import { GridButton } from './GridOverlay';
import { setScrubbing } from '../engine/audio';
import { fps, snapFrame, tc } from '../engine/rulerTicks';
import { SourceOverlay, useSource } from './SourcePanel';
import { useTakeScope } from './takeScope';
import { takeById } from '../engine/takes';

const fmt = (t: number) => tc(t);

/** 預覽面板 = 畫面 + 播放控制列（與時間軸同步）；打開素材預覽時暫時蓋掉 */
export function PreviewPanel() {
  const src = useSource((s) => s.open);
  return (
    <div className={`preview-panel ${src ? 'src-on' : ''}`}>
      <Preview />
      <Transport />
      <SourceOverlay />
    </div>
  );
}

function Transport() {
  const playing = useSession((s) => s.playing);
  const time = useSession((s) => s.time);
  const loop = useSession((s) => s.loop);
  const dur = useStore((s) => projectDuration(s));
  const clips = useStore((s) => s.clips);
  const floating = useLayout((s) => s.floating);
  const repeat = useLayout((s) => s.repeat);
  const ex = useSession((s) => s.exporting);
  const S = useStore.getState();
  const barRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // 編輯視窗開著：播放列只看那個片段（時間從片段開頭算）；否則是整個專案
  const scope = useEditorScope();
  const takeScope = useTakeScope();
  const take = takeById(takeScope.id ?? undefined);
  const t0 = take ? 0 : scope?.a ?? 0;
  const total = Math.max(take ? take.duration : scope ? scope.b - scope.a : dur, 0.001);
  // 匯出中：播放列跟著正在輸出的那一格跑
  const local = Math.min(total, Math.max(0, (take ? takeScope.time : ex ? ex.t : time) - t0));

  const cuts = useMemo(() => {
    const set = new Set<number>();
    for (const c of take ? take.clips : clips) {
      set.add(+(c.start - t0).toFixed(3));
      set.add(+(c.start + c.duration - t0).toFixed(3));
    }
    return [...set].filter((t) => t > 0 && t < total);
  }, [clips, take, total, t0]);

  /** 播放列上的位置 → 片段內 / 專案時間（回傳的是播放列上的時間，0 ~ total） */
  const tAt = (x: number) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.min(total - (scope || take ? 1 / fps() : 0), Math.max(0, ((x - r.left) / r.width) * total));
  };

  const seek = (t: number) => take ? useTakeScope.getState().setTime(t) : useSession.getState().setTime(t);

  const scrub = (e: React.PointerEvent) => {
    e.preventDefault();
    const wasPlaying = useSession.getState().playing;
    useSession.getState().setPlaying(false);
    seek(snapFrame(t0 + tAt(e.clientX)));
    const mv = (ev: PointerEvent) => {
      setScrubbing(true);
      seek(snapFrame(t0 + tAt(ev.clientX)));
    };
    const up = () => {
      setScrubbing(false);
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);




      if (wasPlaying) useSession.getState().setPlaying(true);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);

  };

  const step = (d: number) => () => seek(take ? Math.min(total - 1 / fps(), Math.max(0, useTakeScope.getState().time + d))
    : scope ? Math.min(scope.b - 1 / fps(), Math.max(scope.a, useSession.getState().time + d)) : Math.max(0, useSession.getState().time + d));

  return (
    <div className={`transport ${ex ? 'exporting' : ''}`}>
      <div
        className="scrub"
        ref={barRef}
        onPointerDown={scrub}
        onPointerMove={(e) => setHover(tAt(e.clientX))}
        onPointerLeave={() => setHover(null)}
      >
        <div className="scrub-track">
          {loop && !scope && !take && <div className="scrub-loop" style={{ left: `${(loop.a / total) * 100}%`, width: `${((loop.b - loop.a) / total) * 100}%` }} />}
          <div className="scrub-fill" style={{ width: `${(local / total) * 100}%` }} />
          {cuts.map((c) => <div key={c} className="scrub-cut" style={{ left: `${(c / total) * 100}%` }} />)}
        </div>
        <div className="scrub-thumb" style={{ left: `${(local / total) * 100}%` }} />
        {hover !== null && <div className="scrub-tip" style={{ left: `${(hover / total) * 100}%` }}>{fmt(hover)}</div>}
      </div>
      <div className="transport-row">
        <button className="tp skip" title={$t('回到開頭 (Home)')} onClick={() => seek(t0)}><SkipBack size={15} /></button>
        <button className="tp step" title={$t('上一格 (←)')} onClick={step(-1 / fps())}><StepBack size={15} /></button>
        <button className="tp play" title={$t('播放 / 暫停 (Space)')} onClick={useSession.getState().togglePlay}>{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
        <button className="tp step" title={$t('下一格 (→)')} onClick={step(1 / fps())}><StepForward size={15} /></button>
        <button className="tp skip" title={$t('到結尾 (End)')} onClick={() => seek(take ? total - 1 / fps() : scope ? scope.b - 1 / fps() : dur)}><SkipForward size={15} /></button>
        <span className="tp-time">{fmt(take || scope ? local : ex ? ex.t : time)} <span className="muted tp-total">/ {fmt(total)}</span></span>
        <span className="spacer" />
        {loop && !scope && <button className="tp on" title={$t('停止循環 (Esc)')} onClick={() => useSession.getState().setLoop(null)}><Repeat1 size={15} /></button>}
        <MonitorVolume />
        <GridButton />
        {/* 不常用的按鈕收進「⋯」，滑過往上展開（跟音量一樣） */}
        <div className="tp-vol tp-more">
          <button className="tp" title={$t('更多')}><Ellipsis size={15} /></button>
          <div className="tp-vol-pop">
            <div className="tp-vol-box tp-more-box">
              <button className={`tp ${repeat ? 'on' : ''}`} title={$t('循環播放')} onClick={() => useLayout.getState().set({ repeat: !repeat })}><Repeat size={15} /></button>
              <PreviewBgButton />
              <button className="tp" title={$t('截圖')} onClick={() => void captureFrame()}><Camera size={15} /></button>
              {!scope && (
                <button
                  className="tp"
                  title={floating ? $t('停駐回主視窗') : $t('分離成浮動視窗')}
                  onClick={() => useLayout.getState().set({ floating: !floating })}
                >
                  {floating ? <Minimize2 size={15} /> : <PictureInPicture2 size={15} />}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 預覽周圍的底色：點一下選顏色，右鍵還原預設 */
function PreviewBgButton() {
  const bg = useLayout((s) => s.previewBg);
  const input = useRef<HTMLInputElement>(null);
  return (
    <button
      className="tp"
      title={$t('預覽底色（右鍵還原）')}
      onClick={() => input.current?.showPicker()}
      onContextMenu={(e) => {
        e.preventDefault();
        useLayout.getState().set({ previewBg: '' });
      }}
    >
      <PaintBucket size={15} />
      <input
        ref={input}
        type="color"
        tabIndex={-1}
        value={bg || '#181b24'}
        onChange={(e) => useLayout.getState().set({ previewBg: e.target.value })}
        style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
      />
    </button>
  );
}

/** 截圖：用輸出解析度重畫目前這一格（不含素材庫的試看），存成 PNG 加到素材庫 */
async function captureFrame() {
  const r = getRenderer();
  if (!r) return;
  const st = useStore.getState();
  const scoped = useTakeScope.getState();
  const take = takeById(scoped.id ?? undefined);
  const time = take ? scoped.time : useSession.getState().time;
  if (useSession.getState().playing) useSession.getState().setPlaying(false);
  // 預覽每一格都會重設大小，這裡改成輸出解析度只影響這一次
  r.setSize(st.format.w, st.format.h, st.format.h);
  r.render(take ? takeCtx(take, makeCtx(st)) : makeCtx(st), time, 'preview', false);
  const blob = await new Promise<Blob | null>((res) => r.canvas.toBlob(res, 'image/png'));
  if (!blob) return toast($t('截圖失敗'), 'error');
  const m = await addMediaBlob(blob, `${$t('截圖')} ${tc(time).replace(/:/g, '-')}.png`);
  toast(m ? $t('已加到素材') : $t('截圖失敗'), m ? undefined : 'error');
}

/** 預覽音量（只影響預覽時聽到的聲音，不影響匯出）：滑過喇叭往上浮出垂直音量條 */
function MonitorVolume() {
  const { volume, muted } = useMonitor();
  const [dragging, setDragging] = useState(false);
  const level = muted ? 0 : volume;
  const pct = Math.round(level * 100);
  const Icon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  const setVol = (v: number) => useMonitor.setState({ volume: Math.round(Math.min(1, Math.max(0, v)) * 100) / 100, muted: false });
  return (
    <div className={`tp-vol ${dragging ? 'dragging' : ''}`}>
      <div className="tp-vol-pop">
        <div className="tp-vol-box">
          <div
            className="tp-vol-track"
            role="slider"
            tabIndex={0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            title={$t('預覽音量 {0}%', pct)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              const el = e.currentTarget;
              const r = el.getBoundingClientRect();
              const at = (y: number) => setVol(1 - (y - r.top) / r.height);
              at(e.clientY);
              setDragging(true);
              const mv = (ev: PointerEvent) => at(ev.clientY);
              const up = () => {
                setDragging(false);
                window.removeEventListener('pointermove', mv);
                window.removeEventListener('pointerup', up);




              };
              window.addEventListener('pointermove', mv);
              window.addEventListener('pointerup', up);

            }}
            onKeyDown={(e) => {
              const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -0.05 : 0;
              if (!d) return;
              e.preventDefault();
              e.stopPropagation();
              setVol(level + d);
            }}
            onDoubleClick={() => setVol(1)}
          >
            <div className="tp-vol-fill" style={{ height: `${pct}%` }} />
            <div className="tp-vol-thumb" style={{ bottom: `${pct}%` }} />
          </div>
          <span>{pct}</span>
        </div>
      </div>
      <button className={`tp ${muted ? 'on' : ''}`} title={muted ? $t('取消靜音') : $t('預覽靜音')} onClick={() => useMonitor.setState({ muted: !muted })}><Icon size={15} /></button>
    </div>
  );
}

/** 把同一個 DOM 節點搬進這個位置（停駐 / 浮動切換時預覽不會重建） */
/** 面板搬家前記下裡面各個捲動區的位置（DOM 節點一搬動，捲軸就會回到最上面） */
const scrolls = new WeakMap<HTMLElement, [Element, number, number][]>();
function saveScroll(host: HTMLElement) {
  if (!host.isConnected) return;
  const list: [Element, number, number][] = [];
  for (const el of [host, ...host.querySelectorAll('*')]) if (el.scrollTop || el.scrollLeft) list.push([el, el.scrollTop, el.scrollLeft]);
  scrolls.set(host, list);
}
function restoreScroll(host: HTMLElement) {
  const list = scrolls.get(host);
  if (!list) return;
  for (const [el, t, l] of list) {
    el.scrollTop = t;
    el.scrollLeft = l;
  }
}

export function Slot({ host }: { host: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    saveScroll(host);
    el.appendChild(host);
    resnap(host);
    restoreScroll(host);
    // 新位置的大小可能下一幀才定：再補一次
    const raf = requestAnimationFrame(() => restoreScroll(host));
    return () => {
      cancelAnimationFrame(raf);
      if (host.parentElement === el) {
        saveScroll(host);
        el.removeChild(host);
      }
    };
  }, [host]);
  return <div ref={ref} className="slot" />;
}

/** 可拖曳移動、縮放的浮動視窗 */
export function FloatingWindow({ title, children }: { title: string; children: React.ReactNode }) {
  const saved = useLayout((s) => s.floatRect);
  const set = useLayout((s) => s.set);
  const winRef = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);
  useEffect(() => {
    const r = () => force((n) => n + 1);
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  // 永遠保持在視窗內（視窗縮小時也一樣）
  const w = Math.min(saved.w, innerWidth - 16);
  const h = Math.min(saved.h, innerHeight - 16);
  const rect = { w, h, x: Math.min(Math.max(saved.x, 8 - w + 120), innerWidth - 120), y: Math.min(Math.max(saved.y, 8), innerHeight - h - 8) };

  const drag = (e: React.PointerEvent, mode: 'move' | 'r' | 'b' | 'rb' | 'l' | 'lb' | 't' | 'lt' | 'rt') => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY, r0 = { ...rect };
    let latest = r0, moved = false, raf = 0;
    const applyDOM = () => {
      const el = winRef.current;
      if (!el) return;
      if (mode === 'move') {
        el.style.transform = `translate3d(${latest.x - r0.x}px, ${latest.y - r0.y}px, 0)`;
      } else {
        el.style.left = `${latest.x}px`;
        el.style.top = `${latest.y}px`;
        el.style.width = `${latest.w}px`;
        el.style.height = `${latest.h}px`;
      }
    };
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      const r = { ...r0 };
      if (mode === 'move') {
        r.x = Math.min(innerWidth - 80, Math.max(-r0.w + 80, r0.x + dx));
        r.y = Math.min(innerHeight - 40, Math.max(0, r0.y + dy));
      }
      // 最小寬度跟停駐的預覽一樣（播放列的按鈕放得下）
      if (mode.includes('r')) r.w = Math.max(280, r0.w + dx);
      if (mode.includes('l')) { r.w = Math.min(r0.x + r0.w - 8, Math.max(280, r0.w - dx)); r.x = r0.x + r0.w - r.w; }
      if (mode.includes('b')) r.h = Math.max(260, r0.h + dy);
      if (mode.includes('t')) { r.h = Math.min(r0.y + r0.h - 8, Math.max(260, r0.h - dy)); r.y = r0.y + r0.h - r.h; }
      latest = r;
      moved = true;
      if (mode === 'move') applyDOM();
      else if (!raf) raf = requestAnimationFrame(() => { raf = 0; applyDOM(); });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (winRef.current) winRef.current.style.transform = '';
      if (moved) set({ floatRect: latest });
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div ref={winRef} className="float-win" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      <div className="float-title" onPointerDown={(e) => drag(e, 'move')} onDoubleClick={() => set({ floating: false })}>
        <span>{title}</span>
        <button title={$t('停駐回主視窗')} onPointerDown={(e) => e.stopPropagation()} onClick={() => set({ floating: false })}><Minimize2 size={14} /></button>
      </div>
      <div className="float-body">{children}</div>
      <div className="rz t" onPointerDown={(e) => drag(e, 't')} />
      <div className="rz r" onPointerDown={(e) => drag(e, 'r')} />
      <div className="rz l" onPointerDown={(e) => drag(e, 'l')} />
      <div className="rz b" onPointerDown={(e) => drag(e, 'b')} />
      <div className="rz lt" onPointerDown={(e) => drag(e, 'lt')} />
      <div className="rz rt" onPointerDown={(e) => drag(e, 'rt')} />
      <div className="rz rb" onPointerDown={(e) => drag(e, 'rb')} />
      <div className="rz lb" onPointerDown={(e) => drag(e, 'lb')} />
    </div>
  );
}

/** 面板之間可拖曳的分隔線 */
export function Splitter({
  dir,
  value,
  onChange,
  min,
  max,
  invert,
  onReset,
}: {
  dir: 'v' | 'h';
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: () => number;
  invert?: boolean;
  onReset?: () => void;
}) {
  const [active, setActive] = useState(false);
  return (
    <div
      className={`splitter ${dir} ${active ? 'active' : ''}`}
      onDoubleClick={onReset}
      title={$t('拖曳調整大小，雙擊重設')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const p0 = dir === 'v' ? e.clientX : e.clientY;
        const v0 = value;
        setActive(true);
        document.body.classList.add(dir === 'v' ? 'resizing-v' : 'resizing-h');
        const mv = (ev: PointerEvent) => {
          const d = ((dir === 'v' ? ev.clientX : ev.clientY) - p0) * (invert ? -1 : 1);
          onChange(Math.round(Math.min(max(), Math.max(min, v0 + d))));
        };
        const up = () => {
          setActive(false);
          document.body.classList.remove('resizing-v', 'resizing-h');
          window.removeEventListener('pointermove', mv);
          window.removeEventListener('pointerup', up);




        };
        window.addEventListener('pointermove', mv);
        window.addEventListener('pointerup', up);

      }}
    />
  );
}
