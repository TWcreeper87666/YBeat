import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, Dices, Plus, Redo2, Undo2 } from 'lucide-react';
import { $t } from '../../i18n';
import { uid, useStore } from '../../store';
import { songSource, useAutoEditRun } from '../../engine/autoEditApply';
import { useAutoEdit } from '../../engine/autoEditSettings';
import { editBoard, ensurePrep, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { redo, undo, useHistory } from '../../engine/history';
import { groupsIn } from '../dockTree';
import { useDock } from '../Dock';
import { dragPan } from '../middlePan';
import { Switch } from '../Toggle';
import { openMenu, useLayout } from '../uiStore';
import { ViewScrollbar, wheelViewAction } from '../wheelView';
import { timelineTimeBeat, beatPixel, pixelBeat } from './beatView';
import { BoardRows } from './rows';
import { readRowHeights, rowDefaults, ROW_KEY } from './trackLayout';

const fixedLabels: { id: string; name: string; roll?: 'cuts' | 'shots' }[] = [
  { id: 'ruler', name: '尺規' }, { id: 'music', name: '音樂' }, { id: 'energy', name: '能量' },
  { id: 'sections', name: '樂段' }, { id: 'zones', name: '分段' },
  { id: 'cuts', name: '切點', roll: 'cuts' },
  { id: 'shots', name: '鏡頭', roll: 'shots' },
  { id: 'pops', name: '跳出' }, { id: 'speed', name: '變速' },
];

/** 編排：自動剪輯分頁左邊的時間軸（選取的東西在「屬性」分頁顯示） */
export function AeBoardPanel() {
  const visible = useDock((s) => groupsIn(s.layout).some((g) => g.active === 'auto'));
  const { prep, board, plan, snap, selection, select, setSnap, preparing, error } = useAeBoardEdit();
  const { canUndo, canRedo } = useHistory();
  const take = useAutoEdit((s) => s.lastTake);
  const song = useAutoEdit((s) => s.song);
  const rules = useAutoEdit((s) => s.rules);
  const popOn = useAutoEdit((s) => s.popOn), speedOn = useAutoEdit((s) => s.speedOn);
  const media = useStore((s) => s.media);
  const run = useAutoEditRun();
  const time = useStore((s) => s.time), playing = useStore((s) => s.playing);
  const audios = useStore((s) => s.audios);
  const [view, setView] = useState<[number, number]>([0, 32]);
  const [width, setWidth] = useState(1);
  const [heights, setHeights] = useState(() => ({ ...rowDefaults,
    ...readRowHeights(typeof localStorage === 'undefined' ? null : localStorage.getItem(ROW_KEY)) }));
  const panelRef = useRef<HTMLDivElement>(null), centerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pauseFollow = useRef(0);
  const n = prep?.n ?? 1, span = view[1] - view[0];
  const source = prep ? songSource(useStore.getState(), prep.song) : null;
  const takeStart = audios.find((a) => a.take === take?.id && a.mediaId === prep?.song.mediaId)?.start ?? 0;
  const head = source ? timelineTimeBeat(source, time, takeStart) : 0;
  const changeView = (next: [number, number], manual = true) => {
    if (manual) pauseFollow.current = Date.now() + 1500;
    setView(next);
  };

  useEffect(() => { if (visible) void ensurePrep(); }, [visible, take, song, media]);
  useEffect(() => {
    if (prep) setView([0, Math.min(prep.n, 32)]);
  }, [prep]);
  useEffect(() => {
    const el = centerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(1, el.clientWidth)));
    ro.observe(el); setWidth(Math.max(1, el.clientWidth));
    return () => ro.disconnect();
  }, [visible, take, prep]);
  useEffect(() => {
    if (!visible || !playing || !prep || Date.now() < pauseFollow.current || (head >= view[0] && head <= view[1])) return;
    const left = Math.max(0, Math.min(prep.n - span, Math.floor(head / span) * span));
    setView([left, left + span]);
  }, [visible, playing, head, prep, view, span]);

  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const action = wheelViewAction(e, useLayout.getState().wheelScroll, true);
    if (action.kind === 'zoom') {
      const nextSpan = Math.max(0.125, Math.min(n, span * Math.exp(action.delta * .0015)));
      const rect = centerRef.current!.getBoundingClientRect();
      const anchor = pixelBeat(e.clientX - rect.left, view, width);
      const ratio = (anchor - view[0]) / span;
      const left = Math.max(0, Math.min(n - nextSpan, anchor - ratio * nextSpan));
      changeView([left, left + nextSpan]);
    } else if (action.kind === 'scrollY') {
      if (bodyRef.current) bodyRef.current.scrollTop += action.delta;
      pauseFollow.current = Date.now() + 1500;
    } else {
      const left = Math.max(0, Math.min(n - span, view[0] + action.delta * span / width));
      changeView([left, left + span]);
    }
  };
  useEffect(() => {
    const el = centerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [visible, prep]);
  const pan = (e: React.PointerEvent) => {
    if (e.button !== 1) return;
    const initial = view;
    const top = bodyRef.current?.scrollTop ?? 0;
    dragPan(e, (dx, dy) => {
      const left = Math.max(0, Math.min(n - span, initial[0] - dx * span / width));
      changeView([left, left + span]);
      if (bodyRef.current) bodyRef.current.scrollTop = top - dy;
    });
  };
  const reroll = (type: 'cuts' | 'shots' | 'auto' | 'all') => {
    if (!board) return;
    const flags = type === 'auto' ? { cuts: true, shots: true, tr: true, fx: true }
      : type === 'all' ? { all: true } : { [type]: true };
    void editBoard(board, flags);
  };
  const addRule = () => {
    const st = useAutoEdit.getState();
    const rule = { id: uid(), moduleId: 'fx-shake', on: true, when: 'beat' as const,
      every: 1 as const, levels: [2 as const], chance: 1 };
    st.set({ rules: [...st.rules, rule], recipe: 'custom', params: { ...st.params, id: 'custom' } });
    select({ kind: 'track', id: rule.id });
  };
  const setHeight = (id: string, value: number) => {
    const next = { ...heights, [id]: Math.max(20, Math.round(value)) };
    setHeights(next); localStorage.setItem(ROW_KEY, JSON.stringify(next));
  };
  const labels: { id: string; name: string; roll?: 'cuts' | 'shots' }[] =
    [...fixedLabels, ...rules.map((r, i) => ({ id: r.id, name: `${$t('特效層')} ${i + 1}` })),
    { id: 'add', name: '＋ 特效層' }];

  const zoom = Math.log(Math.max(1, n) / span) / Math.log(Math.max(2, n * 8));
  const zoomTo = (value: number) => {
    const nextSpan = Math.max(0.125, Math.min(n, n / Math.pow(Math.max(2, n * 8), value)));
    const anchor = (view[0] + view[1]) / 2;
    const left = Math.max(0, Math.min(n - nextSpan, anchor - nextSpan / 2));
    changeView([left, left + nextSpan]);
  };
  return <div ref={panelRef} className="aeb-panel" tabIndex={0}>
    {!prep && !preparing ? <div className="aeb-empty">{run.running ? run.label : $t('還沒產生')}</div> : <>
      <div className="tl-toolbar aeb-toolbar">
        <button className="tbtn" disabled={!canUndo} onClick={undo} title="復原 (Ctrl+Z)"><Undo2 size={15} /></button>
        <button className="tbtn" disabled={!canRedo} onClick={redo} title="重做 (Ctrl+Shift+Z)"><Redo2 size={15} /></button>
        <span className="sep" />
        <button className={`tbtn ${snap ? 'on' : ''}`} onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom + 2, [1, 2, 4, 8, 0].map((value) => ({
            label: value ? value === 1 ? '1 拍' : `1/${value} 拍` : '關',
            checked: snap === value, action: () => setSnap(value),
          })));
        }}>吸附 <ChevronDown size={11} /></button>
        <button className="tbtn" onClick={() => reroll('auto')}><Dices size={14} /> <span className="tb-lbl">{$t('重抽')}</span></button>
        <button className="tbtn" title={$t('重抽選項')} onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom, [
            { label: $t('重抽自動的'), action: () => reroll('auto') },
            { label: $t('全部重抽'), action: () => reroll('all') },
          ]);
        }}><ChevronDown size={11} /></button>
        {plan && <span className="aeb-stat">
          {$t('鏡頭')} {plan.shots.length} · {$t('平均')} {(n / Math.max(1, plan.shots.length)).toFixed(1)} {$t('拍')}
        </span>}
        <span className="spacer" />
        <input className="zoom" type="range" min={0} max={1000} value={Math.max(0, Math.min(1000, zoom * 1000))}
          onChange={(e) => zoomTo(+e.target.value / 1000)} title="縮放" />
        <button className="tbtn" onClick={() => changeView([0, n])} title="符合視窗"><ArrowLeftRight size={14} /> <span className="tb-lbl">符合視窗</span></button>
      </div>
      {preparing ? <div className="aeb-empty">{$t('準備編排…')}</div> : error ? <div className="aeb-empty">{error}</div>
        : prep && board && plan ? <div ref={bodyRef} className="aeb-body">
          <div className="aeb-labels">{labels.map((row) => <div key={row.id}
            className={`aeb-row-label ${selection?.kind === 'track' && selection.id === row.id ? 'on' : ''}`}
            style={{ height: heights[row.id] ?? 48 }} onClick={() => row.id === 'add' ? addRule() : select({ kind: 'track', id: row.id })}
            onContextMenu={(e) => { if (!rules.some((r) => r.id === row.id)) return; e.preventDefault();
              openMenu(e.clientX, e.clientY, [{ label: $t('刪除'), action: () => {
                const st = useAutoEdit.getState();
                st.set({ rules: st.rules.filter((r) => r.id !== row.id), recipe: 'custom',
                  params: { ...st.params, id: 'custom' } }); select(null);
              } }]); }}>
            <span>{row.id === 'add' ? <><Plus size={12} />{$t('特效層')}</> : $t(row.name)}</span>
            {row.id === 'pops' || row.id === 'speed' || rules.some((r) => r.id === row.id)
              ? <span onClick={(e) => e.stopPropagation()}><Switch
                v={row.id === 'pops' ? popOn : row.id === 'speed' ? speedOn : !!rules.find((r) => r.id === row.id)?.on}
                on={(v) => { const st = useAutoEdit.getState(); if (row.id === 'pops') st.set({ popOn: v });
                  else if (row.id === 'speed') st.set({ speedOn: v });
                  else st.set({ rules: st.rules.map((r) => r.id === row.id ? { ...r, on: v } : r),
                    recipe: 'custom', params: { ...st.params, id: 'custom' } }); }} /></span> : null}
            {row.roll && <button className="title-icon" title={$t('重抽')}
              onClick={(e) => { e.stopPropagation(); if (row.roll) reroll(row.roll); }}><Dices size={13} /></button>}
            {row.id !== 'add' && <i className="aeb-resize" onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault(); e.stopPropagation(); const start = e.clientY, original = heights[row.id] ?? 48;
              const move = (ev: PointerEvent) => setHeight(row.id, original + ev.clientY - start);
              const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
              window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
            }} />}
          </div>)}</div>
          <div ref={centerRef} className="aeb-center ae-segs-drop" onPointerDown={pan}>
            <BoardRows prep={prep} board={board} plan={plan} view={view} width={width} snap={snap}
              selection={selection} select={select} takeStart={takeStart} heights={heights} />
            <div className="aeb-playhead" style={{ left: beatPixel(head, view, width) }} />
            <ViewScrollbar a={view[0]} b={view[1]} dur={n} onChange={(next) => changeView(next)} />
          </div>
        </div> : <div className="aeb-empty">{$t('準備編排…')}</div>}
    </>}
  </div>;
}
