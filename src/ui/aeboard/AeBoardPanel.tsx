import { useSession } from '../../sessionStore';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { blocksOf } from '../../engine/takes';
import { confirmDialog } from '../uiStore';
import { Activity, ArrowLeftRight, Magnet, ArrowRightLeft, ChevronDown, ChevronRight, Dices, Eye, EyeOff, Film, Gauge, LayoutPanelLeft, Lock, Music, Plus, Redo2, Scissors, Sparkles, Undo2, Unlock, Wand2 } from 'lucide-react';
import { $t, displayName } from '../../i18n';
import { makeClip, projectDuration, uid, useStore } from '../../store';
import { snapFrame } from '../../engine/rulerTicks';
import { setScrubbing } from '../../engine/audio';
import { generateAutoEdit, songSource, useAutoEditRun, zoneTime } from '../../engine/autoEditApply';
import { snapActive } from '../snapKey';
import { openTake, useAutoEdit } from '../../engine/autoEditSettings';
import { applySettings, applyZones, cutsLocked, editBoard, ensurePrep, loadBoardMusic, rowLocked, toggleBoardLock, setBoardVisible, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { redo, undo, useHistory } from '../../engine/history';
import { groupsIn } from '../dockTree';
import { useDock } from '../Dock';
import { openMenu, useLayout } from '../uiStore';
import { timelineTimeBeat, beatSeconds, beatTimelineTime, beatPixel, beatRulerSteps, pixelBeat } from './beatView';
import { BlockRows } from './BlockRows';
import { TimelineFrame } from '../tl/TimelineFrame';
import { addZone } from '../AeZones';
import { currentZones } from '../../engine/autoEditApply';
import { readRowHeights, rowDefaults, ROW_KEY } from './trackLayout';
import { setTakeScope, useTakeScope } from '../takeScope';

type Label = { id: string; name: string; icon: React.ReactNode; roll?: 'cuts' | 'shots' | 'fx' | 'tr' };
const I = 13;
const fixedLabels: Label[] = [
  { id: 'ruler', name: '', icon: null }, { id: 'music', name: '音樂', icon: <Music size={I} /> },
  { id: 'energy', name: '能量', icon: <Activity size={I} /> }, { id: 'zones', name: '分段', icon: <LayoutPanelLeft size={I} /> },
  { id: 'shots', name: '鏡頭', icon: <Film size={I} />, roll: 'shots' },
  { id: 'cuts', name: '切點', icon: <Scissors size={I} /> },
  { id: 'tr', name: '轉場', icon: <ArrowRightLeft size={I} /> },
  { id: 'speed', name: '變速', icon: <Gauge size={I} /> },
  { id: 'joints', name: '交界', icon: <Sparkles size={I} /> },
  { id: 'fx-group', name: '特效層', icon: <Wand2 size={I} /> },
];

/** 編排：自動剪輯分頁左邊的時間軸（選取的東西在「屬性」分頁顯示） */
export function AeBoardPanel() {
  const visible = useDock((s) => groupsIn(s.layout).some((g) => g.active === 'auto'));
  const { view: data, board, plan, snap, selection, select, setSnap, preparing, error } = useAeBoardEdit();
  const { canUndo, canRedo } = useHistory();
  const take = useAutoEdit((s) => s.lastTake);
  const takeExists = useAutoEdit((s) => s.takes.some((t) => t.id === s.lastTake?.id));
  const song = useAutoEdit((s) => s.song);
  const rules = useAutoEdit((s) => s.rules);
  const popOn = useAutoEdit((s) => s.popOn), speedOn = useAutoEdit((s) => s.speedOn);
  const media = useStore((s) => s.media);
  const magnet = useSession((s) => s.snap);
  const modules = useStore((s) => s.modules);
  const run = useAutoEditRun();
  const mainTime = useSession((s) => s.time), playing = useSession((s) => s.playing);
  const scope = useTakeScope();
  useLayoutEffect(() => {
    const id = visible && take && takeExists ? take.id : null;
    setTakeScope(id, useStore.getState().clips);
  }, [visible, take?.id, takeExists]);
  useLayoutEffect(() => () => setTakeScope(null, useStore.getState().clips), []);
  const time = scope.id === take?.id ? scope.time : mainTime;
  const clips = useStore((s) => s.clips);
  const [view, setView] = useState<[number, number]>([0, 32]);
  const [width, setWidth] = useState(1);
  const [custom, setCustom] = useState(() => readRowHeights(typeof localStorage === 'undefined' ? null : localStorage.getItem(ROW_KEY)));
  const [fxOpen, setFxOpen] = useState(true);
  const trackSize = useLayout((s) => s.trackSize);
  const defaults = rowDefaults(trackSize);
  const heights: Record<string, number> = { ...defaults, ...custom };
  const held = useRef(false);
  const n = data?.n ?? 1, span = view[1] - view[0];
  // 吸附的格子 = 尺規上的小格（跟著縮放變；鍵盤微調、在播放頭切一刀也用它）
  const grid = 1 / beatRulerSteps(width / Math.max(1e-6, span)).minor;
  useEffect(() => { if (grid !== snap) setSnap(grid); }, [grid, snap, setSnap]);
  const source = data ? songSource(useStore.getState(), data.song) : null;
  // 那一版的 0 秒在主時間軸上的位置（指向它的第一塊；沒有就當 0）
  const block = take ? blocksOf(clips, take.id)[0] : undefined;
  const takeStart = scope.id === take?.id ? 0 : block ? block.start - block.in : 0;
  const head = source ? timelineTimeBeat(source, time, takeStart) : 0;
  const changeView = (next: [number, number]) => {
    setView(next);
  };

  // 波形 / 樂段先出來；準備（素材分析）分開跑，不要等音樂分析（它卡住時編排永遠出不來）
  useEffect(() => { if (visible) { void loadBoardMusic(); void ensurePrep(); } }, [visible, take, song, media]);
  const labelPx = useLayout((s) => s.aebLabelPx);
  useLayoutEffect(() => {
    if (data) {
      const sp = Math.min(data.n, 32);
      const left = Math.max(0, Math.min(data.n - sp, head - sp / 2));
      setView([left, left + sp]);
    }
  }, [data?.song.mediaId, data?.song.a, data?.song.b, data?.n]);
  // 滑鼠按著（拖東西）的時候播放頭跑出畫面不跟著捲（跟主時間軸一樣）
  useEffect(() => {
    const down = () => { held.current = true; };
    const up = () => { held.current = false; };
    window.addEventListener('pointerdown', down, true); window.addEventListener('pointerup', up, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up, true); };
  }, []);
  // 跟主時間軸一樣：播放頭跑出畫面（右邊留 40px）時，播放中 = 翻頁（播放頭到左邊）；
  // 停著（Home / End、方向鍵、選方塊…）= 捲到播放頭在中間；只看播放頭有沒有動，自己捲走的畫面不會被拉回來
  const viewRef = useRef(view);
  viewRef.current = view;
  // 只在播放頭動了 / 開始播放 / 分頁打開時跟著捲；改了編排（data 換新）不捲，不然拖完方塊畫面會被拉回播放頭
  const followed = useRef<{ time: number; playing: boolean; visible: boolean } | null>(null);
  useLayoutEffect(() => {
    const [v0, v1] = viewRef.current, sp = v1 - v0;
    if (!visible || !data) return;
    const prev = followed.current;
    followed.current = { time, playing, visible };
    if (prev && prev.time === time && prev.playing === playing && prev.visible === visible) return;
    const out = head > v1 - 40 * sp / Math.max(1, width) || head < v0;
    if (!out || (!playing && held.current)) return;
    const left = Math.max(0, Math.min(n - sp, playing ? head : head - sp / 2));
    setView([left, left + sp]);
  }, [visible, playing, head, n, data, width, time]);

  // 鍵盤換了選取（Ctrl+方向鍵）：選到的跑出畫面就捲過去；用滑鼠點 / 拖的不捲（跟主時間軸一樣）
  const reveal = useAeBoardEdit((s) => s.reveal);
  useEffect(() => {
    if (!reveal) return;
    const b = reveal.beat;
    if (b >= view[0] && b <= view[1]) return;
    const left = Math.max(0, Math.min(n - span, b - span / 4));
    changeView([left, left + span]);
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const fit = () => changeView([0, n]);
    window.addEventListener('ae-board-fit', fit);
    return () => window.removeEventListener('ae-board-fit', fit);
  }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
  const reroll = (type: 'cuts' | 'shots' | 'fx' | 'tr' | 'auto' | 'all') => {
    if (!board) return;
    const flags = type === 'auto' ? { cuts: true, shots: true, tr: true, fx: true }
      : type === 'all' ? { all: true } : { [type]: true };
    void editBoard(board, flags);
  };
  const addRule = () => {
    const st = useAutoEdit.getState();
    const rule = { id: uid(), moduleId: 'fx-shake', on: true, when: 'beat' as const,
      every: 1 as const, levels: [2 as const], chance: 1 };
    applySettings({ rules: [...st.rules, rule], recipe: 'custom', params: { ...st.params, id: 'custom' } }, 'fx');
    select({ kind: 'track', id: rule.id });
  };
  const setHeight = (id: string, value: number | undefined) => {
    const next = { ...custom };
    if (value === undefined) delete next[id]; else next[id] = Math.max(20, Math.round(value));
    setCustom(next); localStorage.setItem(ROW_KEY, JSON.stringify(next));
  };
  const fxIds = [...new Set([...(song?.zones ?? []).flatMap((z) => z.fx?.map((r) => r.moduleId) ?? []), ...rules.map((r) => r.moduleId)])];
  const labels: Label[] =
    [...fixedLabels, ...(fxOpen ? [...fxIds.map((id) => ({ id: `fx:${id}`, name: displayName(modules.find((m) => m.id === id)?.name ?? id),
      icon: <Wand2 size={I} /> })),
    { id: 'add', name: '特效層', icon: <Plus size={I} /> }] : [])];
  // 可以關掉的軌道：跳出、變速、每一層特效
  const isOn = (id: string): boolean | undefined => id === 'pops' ? popOn : id === 'speed' ? speedOn
    : rules.find((r) => r.id === id)?.on;
  // 眼睛：只顯示 / 隱藏（方塊留著、編排不動；隱藏的不放進這一版）
  const setOn = (id: string, v: boolean) => {
    const st = useAutoEdit.getState();
    const lane = st.rules.findIndex((r) => r.id === id);
    void setBoardVisible(() => {
      if (id === 'pops') st.set({ popOn: v });
      else if (id === 'speed') st.set({ speedOn: v });
      else st.set({ rules: st.rules.map((r) => r.id === id ? { ...r, on: v } : r), recipe: 'custom', params: { ...st.params, id: 'custom' } });
    }, (p) => !v || (id === 'pops' ? p.pops.length > 0 : id === 'speed' ? p.shots.some((x) => x.speed) : p.overlays.some((o) => o.lane === lane)));
  };

  const zoom = Math.log(Math.max(1, n) / span) / Math.log(Math.max(2, n * 8));
  const zoomTo = (value: number) => {
    const nextSpan = Math.max(0.125, Math.min(n, n / Math.pow(Math.max(2, n * 8), value)));
    const anchor = (view[0] + view[1]) / 2;
    const left = Math.max(0, Math.min(n - nextSpan, anchor - nextSpan / 2));
    changeView([left, left + nextSpan]);
  };
  const takes = useAutoEdit((s) => s.takes);
  // 版本：切換正在編輯哪一版、放到時間軸、刪除（時間軸上的片段一起移除）
  const versionMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu(r.left, r.bottom + 2, takes.map((t) => {
      return { label: t.name, checked: t.id === take?.id, submenu: [
        { label: $t('編輯'), action: () => openTake(t.id) },
        { label: $t('放到時間軸'), action: () => {
          const at = projectDuration(useStore.getState());
          useStore.setState((x) => ({ clips: [...x.clips, makeClip({ mediaId: '', nest: t.id, name: t.name, start: at, duration: t.duration, trackId: x.tracks.video[0].id, in: 0 })] }));
        } },
        { separator: true as const },
        { label: $t('刪除'), danger: true, action: async () => {
          // 時間軸上指向這一版的片段一起移除
          const blocks = useStore.getState().clips.filter((c) => c.nest === t.id);
          if (!await confirmDialog({ title: $t('刪除這一版？'), danger: true, ok: $t('刪除'),
            message: blocks.length ? `${t.name} · ${$t('時間軸上的片段會一起移除（{0}）', blocks.length)}` : t.name })) return;
          if (blocks.length) {
            const ids = new Set(blocks.map((c) => c.id));
            useStore.setState((x) => ({ clips: x.clips.filter((c) => !ids.has(c.id)) }));
            useSession.setState((x) => ({
              selected: x.selected.filter((k) => !(k.startsWith('clip:') && ids.has(k.slice(5)))),
              ...(x.selection?.type === 'clip' && ids.has(x.selection.id) ? { selection: null } : {}),
            }));
          }
          const st = useAutoEdit.getState();
          st.set({ takes: st.takes.filter((x) => x.id !== t.id), ...(st.lastTake?.id === t.id ? { lastTake: null } : {}) });
        } },
      ] };
    }));
  };
  const toolbar = <>
        <button className="tbtn" disabled={run.running} onClick={() => void generateAutoEdit(false)} title={$t('產生一版自動剪輯')}><Plus size={14} /> <span className="tb-lbl">{$t('新增')}</span></button>
        <button className="tbtn" disabled={!takes.length} onClick={versionMenu}>{take ? takes.find((t) => t.id === take.id)?.name ?? $t('版本') : $t('版本')} <ChevronDown size={11} /></button>
        <span className="sep" />
        <button className="tbtn" disabled={!canUndo} onClick={undo} title={$t('復原 (Ctrl+Z)')}><Undo2 size={15} /></button>
        <button className="tbtn" disabled={!canRedo} onClick={redo} title={$t('重做 (Ctrl+Shift+Z)')}><Redo2 size={15} /></button>
        <span className="sep" />
        {/* 跟主時間軸一樣：磁吸開關（N；拖曳中按住 Shift 暫時反過來）；吸尺規上的格子（跟著縮放） */}
        <button className={`tbtn ${magnet ? 'on' : ''}`} onClick={() => useSession.getState().setSnap(!magnet)} title={$t('磁吸對齊 (N)')}>
          <Magnet size={14} /> <span className="tb-lbl">{$t('磁吸')}</span></button>

        {plan && <span className="aeb-stat">
          {$t('鏡頭')} {plan.shots.length} · {$t('平均')} {(n / Math.max(1, plan.shots.length)).toFixed(1)} {$t('拍')}
        </span>}
        {preparing && <span className="aeb-preparing">{$t('準備中…')}</span>}
        <span className="spacer" />
        <input className="zoom" type="range" min={0} max={1000} value={Math.max(0, Math.min(1000, zoom * 1000))}
          onChange={(e) => zoomTo(+e.target.value / 1000)} title={$t('時間軸縮放（Ctrl+滾輪）')} />
        <button className="tbtn" onClick={() => changeView([0, n])} title={$t('整首符合視窗 (\\)')}><ArrowLeftRight size={14} /> <span className="tb-lbl">{$t('符合')}</span></button>
      </>;
  return <div className="aeb-panel" tabIndex={0}>
    {!takeExists || (!data && !preparing) ? <div className="aeb-empty">{!run.running && $t('還沒產生')}</div> : <>
      {data && board && plan ? <BlockRows data={data} board={board} plan={plan} view={view} width={width}
        rowIds={labels.map((r) => r.id)} selection={selection} select={select} render={(contents) =>
        <TimelineFrame id="ae-board" className="aeb-frame" contentClassName="ae-segs-drop"
          toolbar={toolbar}
          rows={labels.map((row, i) => { const on = isOn(row.id); return { id: row.id, height: row.id === 'ruler' ? defaults.ruler : heights[row.id] ?? heights.fx,
            className: `${on === false ? 'off' : ''} ${(row.id === 'cuts' ? cutsLocked(board) : rowLocked(board, row.id)) ? 'locked' : ''}`,
            labelClassName: `${selection?.kind === 'track' && selection.id === row.id ? 'on' : ''} ${rowLocked(board, row.id) ? 'locked' : ''}`,
            resizable: row.id !== 'add' && row.id !== 'ruler', marquee: row.id === 'cuts' || row.id === 'zones',
            // 尺規跟主時間軸一樣：左邊是空的角落
            content: contents[i], label: row.id === 'ruler' ? null : row.id === 'add'
              ? <div className="aeb-row-label add"><button className="add-main" onClick={addRule}><Plus size={14} /> {$t('特效層')}</button></div>
              : <div className="aeb-row-label" data-ae-row={row.id}
              onClick={() => row.id === 'fx-group' ? setFxOpen((open) => !open) : select({ kind: 'track', id: row.id })}
              onContextMenu={(e) => { if (!rules.some((r) => r.id === row.id)) return; e.preventDefault();
                openMenu(e.clientX, e.clientY, [{ label: $t('刪除'), disabled: rowLocked(board, row.id), action: () => {
                  const st = useAutoEdit.getState();
                  applySettings({ rules: st.rules.filter((r) => r.id !== row.id), recipe: 'custom',
                    params: { ...st.params, id: 'custom' } }, 'fx'); select(null);
                } }]); }}>
            <span className="tl-name" title={$t(row.name)}>{row.icon} <span className="aeb-label-name">{$t(row.name)}</span>{row.id === 'fx-group' && (fxOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}</span>
            {(on !== undefined || row.roll || ['cuts', 'tr', 'shots', 'pops', 'speed'].includes(row.id)) && <span className="track-btns" onClick={(e) => e.stopPropagation()}>
              {row.roll && <button title={$t('重抽')} disabled={row.id === 'cuts' ? cutsLocked(board) : rowLocked(board, row.id)} onClick={() => reroll(row.roll!)}><Dices size={13} /></button>}
              {on !== undefined && <button className={on ? '' : 'off'} title={$t('顯示 / 隱藏')} onClick={() => void setOn(row.id, !on)}>
                {on ? <Eye size={13} /> : <EyeOff size={13} />}</button>}
              {(['cuts', 'tr', 'shots', 'pops', 'speed'].includes(row.id) || rules.some((r) => r.id === row.id)) &&
                <button title={$t(rowLocked(board, row.id) ? '解鎖' : '鎖住')} onClick={() => toggleBoardLock(row.id)}>
                  {rowLocked(board, row.id) ? <Lock size={13} /> : <Unlock size={13} />}</button>}
            </span>}
            </div> }; })}
          view={view} total={n} units="beats" label={(b) => b + 1}
          unitToPixel={beatPixel} pixelToUnit={pixelBeat}
          labelWidth={labelPx} onLabelWidthChange={(px) => useLayout.getState().set({ aebLabelPx: px })}
          onRowHeightChange={setHeight} onViewChange={changeView} onWidthChange={setWidth}
          onBackgroundClick={() => select(null)}
          wheelScroll={useLayout.getState().wheelScroll} playhead={head}
          // 跟主時間軸一樣：播放中點 / 拖尺規照樣繼續播，播放頭對齊到一格；拖曳時播聲音
          onPlayheadChange={(beat) => { if (!source) return;
            const next = snapFrame(beatTimelineTime(source, beat, takeStart));
            if (scope.id === take?.id) useTakeScope.getState().setTime(next);
            else useSession.getState().setTime(next); }}
          onScrub={setScrubbing}
          onMarquee={({ rowId, a, b, additive }) => {
            if (rowId === 'cuts') { if (Math.abs(b - a) < 3 * span / width) { select(null); return; }
              const beats = board.cuts.filter((c) => c.b >= a && c.b <= b).map((c) => c.b);
              const prior = selection?.kind === 'cut' ? selection.beats : [];
              select({ kind: 'cut', beats: additive ? [...new Set([...prior, ...beats])] : beats });
            } else if (rowId === 'zones' && source) {
              if (Math.abs(b - a) < 3 * span / width) { select(null); return; }
              // 磁吸開著吸尺規的格子，關著就照框的位置
              const q = (v: number) => { const c = Math.max(0, Math.min(n, v)); return snapActive() ? Math.round(c * (snap || 1)) / (snap || 1) : c; };
              const t0 = zoneTime(q(a), source.beats, data.song.b), t1 = zoneTime(q(b), source.beats, data.song.b);
              if (t1 - t0 < 1e-3) return;
              void applyZones(() => {
                addZone(t0, t1);
                const created = currentZones().list.find((z) => Math.abs(z.t0 - t0) < .001 && Math.abs(z.t1 - t1) < .001);
                if (created) select({ kind: 'zone', id: created.id });
              });
            }
          }} />}/> : <div className="aeb-empty">{error ?? $t('準備編排…')}</div>}
    </>}
  </div>;
}
