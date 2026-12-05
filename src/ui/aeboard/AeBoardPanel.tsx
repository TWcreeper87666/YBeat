import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Backpack, ChevronDown, Minus, Plus, Redo2, Undo2 } from 'lucide-react';
import { $t } from '../../i18n';
import { useSession } from '../../sessionStore';
import { makeClip, projectDuration, useStore } from '../../store';
import { blocksOf } from '../../engine/takes';
import { generateAutoEdit, songSource, useAutoEditRun, editZones } from '../../engine/autoEditApply';
import { emptyTakeSets, openTake, useAutoEdit } from '../../engine/autoEditSettings';
import { ensurePrep, loadBoardMusic, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { redo, undo, useHistory } from '../../engine/history';
import { groupsIn } from '../dockTree';
import { useDock } from '../Dock';
import { confirmDialog, openMenu, useLayout } from '../uiStore';
import { setTakeScope, useTakeScope } from '../takeScope';
import { beatTimelineTime } from './beatView';
import { BlockCanvas } from './BlockCanvas';
import { closeSource } from '../SourcePanel';
import { AeStylePanel } from '../AutoEditPanel';

export function AeBoardPanel() {
  const backpackOpen = useLayout((s) => s.aebBackpackOpen);
  const visible = useDock((s) => groupsIn(s.layout).some((g) => g.active === 'auto'));
  const { view, board, plan, preparing, error } = useAeBoardEdit();
  const take = useAutoEdit((s) => s.lastTake);
  const takes = useAutoEdit((s) => s.takes);
  const song = useAutoEdit((s) => s.song);
  const mediaSets = useAutoEdit((s) => s.mediaSets);
  const defaultMediaSetId = useAutoEdit((s) => s.defaultMediaSetId);
  const media = useStore((s) => s.media);
  const run = useAutoEditRun();
  const { canUndo, canRedo } = useHistory();
  const scopeId = useTakeScope((s) => s.id);
  const zoom = useLayout((s) => s.aebCanvas.zoom);
  useLayoutEffect(() => {
    setTakeScope(visible && take && takes.some((t) => t.id === take.id) ? take.id : null, useStore.getState().clips);
  }, [visible, take?.id, takes]);
  useLayoutEffect(() => () => setTakeScope(null, useStore.getState().clips), []);
  useEffect(() => { if (visible) { void loadBoardMusic(); void ensurePrep(); } }, [visible, take, song, media, mediaSets, defaultMediaSetId]);
  const source = view ? songSource(useStore.getState(), view.song) : null;
  const block = take ? blocksOf(useStore.getState().clips, take.id)[0] : undefined;
  const start = scopeId === take?.id ? 0 : block ? block.start - block.in : 0;
  const seek = useCallback((beat: number) => {
    const curView = useAeBoardEdit.getState().view;
    const src = curView ? songSource(useStore.getState(), curView.song) : null;
    if (!src) return;
    closeSource();
    const curTake = useAutoEdit.getState().lastTake;
    const curBlock = curTake ? blocksOf(useStore.getState().clips, curTake.id)[0] : undefined;
    const sId = useTakeScope.getState().id;
    const st = sId === curTake?.id ? 0 : curBlock ? curBlock.start - curBlock.in : 0;
    const next = beatTimelineTime(src, beat, st);
    if (sId === curTake?.id) useTakeScope.getState().setTime(next); else useSession.getState().setTime(next);
  }, []);
  const versions = (e: React.MouseEvent<HTMLButtonElement>) => { const r = e.currentTarget.getBoundingClientRect();
    openMenu(r.left, r.bottom, takes.map((t) => ({ label: t.name, checked: t.id === take?.id, submenu: [
      { label: $t('編輯'), action: () => openTake(t.id) },
      { label: $t('放到時間軸'), action: () => { const at = projectDuration(useStore.getState());
        useStore.setState((s) => ({ clips: [...s.clips, makeClip({ mediaId: '', nest: t.id, name: t.name,
          start: at, duration: t.duration, trackId: s.tracks.video[0].id, in: 0 })] })); } },
      { separator: true as const },
      { label: $t('刪除'), danger: true, action: async () => {
        const blocks = useStore.getState().clips.filter((c) => c.nest === t.id);
        if (!await confirmDialog({ title: $t('刪除這一版？'), danger: true, ok: $t('刪除'), message: t.name })) return;
        if (blocks.length) { const ids = new Set(blocks.map((c) => c.id));
          useStore.setState((s) => ({ clips: s.clips.filter((c) => !ids.has(c.id)) })); }
        const st = useAutoEdit.getState();
        const canvas = st.canvas && {
          ...st.canvas,
          pos: st.canvas.pos && Object.fromEntries(Object.entries(st.canvas.pos).filter(([key]) => !key.startsWith(`${t.id}:`))),
          size: st.canvas.size && Object.fromEntries(Object.entries(st.canvas.size).filter(([key]) => !key.startsWith(`${t.id}:`))),
          loose: st.canvas.loose && Object.fromEntries(Object.entries(st.canvas.loose).filter(([key]) => key !== t.id)),
          order: st.canvas.order && Object.fromEntries(Object.entries(st.canvas.order).filter(([key]) => !key.startsWith(`${t.id}:`))),
        };
        const idx = st.takes.findIndex((x) => x.id === t.id);
        const rest = st.takes.filter((x) => x.id !== t.id);
        const wasOpen = st.lastTake?.id === t.id;
        // 刪掉正在編輯的版本：換到旁邊那一版
        const next = wasOpen ? rest[Math.min(idx, rest.length - 1)] : undefined;
        // 刪光了：歌只留素材和範圍，分段、段落進場、編排都清掉，新的一版從頭來
        st.set({ takes: rest, canvas,
          ...(wasOpen && !next ? { lastTake: null, song: st.song && { mediaId: st.song.mediaId, a: st.song.a, b: st.song.b }, ...emptyTakeSets() } : {}) });
        if (next) openTake(next.id);
      } },
    ] }))); };
  return <div className="aeb-panel" data-key-scope="aeboard">
    <div className="aeb-canvas-toolbar">
      <button className="tbtn" disabled={run.running} onClick={() => void generateAutoEdit(false)}><Plus size={14} />{$t('新增')}</button>
      <button className="tbtn" disabled={!takes.length} onClick={versions}>{takes.find((t) => t.id === take?.id)?.name ?? $t('版本')}<ChevronDown size={12} /></button>
      <span className="sep" /><button className="tbtn" disabled={!canUndo} title={$t('復原')} onClick={undo}><Undo2 size={14} /></button>
      <button className="tbtn" disabled={!canRedo} title={$t('重做')} onClick={redo}><Redo2 size={14} /></button>
      <button className={`tbtn ${backpackOpen ? 'on' : ''}`} title={$t('背包')} onClick={() => useLayout.getState().set({ aebBackpackOpen: !backpackOpen })}><Backpack size={14} /></button>
      {preparing && <span className="aeb-preparing">{$t('準備中…')}</span>}
      <span className="spacer" />
      <AeStylePanel compact />
      <span className="spacer" />
      <div className="aeb-zoom-bar">
        <button title={$t('縮小')} onClick={() => window.dispatchEvent(new CustomEvent('ae-board-zoom', { detail: 1 / 1.2 }))}><Minus size={12} /></button>
        <button className="aeb-zoom-pct" title={$t('符合畫面')} onClick={() => window.dispatchEvent(new Event('ae-board-fit'))}>{Math.round(zoom * 100)}%</button>
        <button title={$t('放大')} onClick={() => window.dispatchEvent(new CustomEvent('ae-board-zoom', { detail: 1.2 }))}><Plus size={12} /></button>
      </div>
    </div>
    <BlockCanvas start={start} seek={seek} backpackOpen={backpackOpen} emptyMessage={!takes.length ? $t('還沒產生') : view && board && plan ? null : (error ?? (preparing ? $t('準備編排…') : $t('還沒產生')))} />
  </div>;
}
