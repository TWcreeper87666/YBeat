import React, { useEffect, useLayoutEffect } from 'react';
import { ChevronDown, Dices, Plus, Redo2, Undo2 } from 'lucide-react';
import { $t } from '../../i18n';
import { useSession } from '../../sessionStore';
import { makeClip, projectDuration, useStore } from '../../store';
import { blocksOf } from '../../engine/takes';
import { generateAutoEdit, songSource, useAutoEditRun, editZones } from '../../engine/autoEditApply';
import { openTake, useAutoEdit } from '../../engine/autoEditSettings';
import { myStyleSettings, styleSettings } from '../../engine/autoEditSettings';
import { STYLE_IDS } from '../../engine/autoEditStyles';
import { applySettings } from '../../engine/aeBoardEdit';
import { editZoneCells, ensurePrep, loadBoardMusic, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { rerollZone } from '../../engine/aeBlocks';
import { redo, undo, useHistory } from '../../engine/history';
import { groupsIn } from '../dockTree';
import { useDock } from '../Dock';
import { confirmDialog, openMenu } from '../uiStore';
import { setTakeScope, useTakeScope } from '../takeScope';
import { beatTimelineTime, timelineTimeBeat } from './beatView';
import { BlockCanvas } from './BlockCanvas';

export function AeBoardPanel() {
  const visible = useDock((s) => groupsIn(s.layout).some((g) => g.active === 'auto'));
  const { view, board, plan, preparing, error } = useAeBoardEdit();
  const take = useAutoEdit((s) => s.lastTake);
  const takes = useAutoEdit((s) => s.takes);
  const song = useAutoEdit((s) => s.song);
  const media = useStore((s) => s.media);
  const run = useAutoEditRun();
  const { canUndo, canRedo } = useHistory();
  const scope = useTakeScope();
  const time = useSession((s) => s.time);
  useLayoutEffect(() => {
    setTakeScope(visible && take && takes.some((t) => t.id === take.id) ? take.id : null, useStore.getState().clips);
  }, [visible, take?.id, takes]);
  useLayoutEffect(() => () => setTakeScope(null, useStore.getState().clips), []);
  useEffect(() => { if (visible) { void loadBoardMusic(); void ensurePrep(); } }, [visible, take, song, media]);
  const source = view ? songSource(useStore.getState(), view.song) : null;
  const block = take ? blocksOf(useStore.getState().clips, take.id)[0] : undefined;
  const start = scope.id === take?.id ? 0 : block ? block.start - block.in : 0;
  const head = source ? timelineTimeBeat(source, scope.id === take?.id ? scope.time : time, start) : 0;
  const seek = (beat: number) => { if (!source) return; const next = beatTimelineTime(source, beat, start);
    if (scope.id === take?.id) useTakeScope.getState().setTime(next); else useSession.getState().setTime(next); };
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
        const st = useAutoEdit.getState(); st.set({ takes: st.takes.filter((x) => x.id !== t.id),
          ...(st.lastTake?.id === t.id ? { lastTake: null } : {}) });
      } },
    ] }))); };
  const reroll = () => { if (!board) return; void editZoneCells(() => {
    editZones((list) => list.map((z) => rerollZone(z, 'all', board.locks)));
    const st = useAutoEdit.getState(), current = st.song;
    if (current?.joints) st.set({ song: { ...current, joints: Object.fromEntries(Object.entries(current.joints).map(([id, joint]) =>
      [id, joint.locked ? joint : { ...joint, seed: Math.random() * 0x100000000 >>> 0 }])) } });
  }, 'all'); };
  const styles = (e: React.MouseEvent<HTMLButtonElement>) => { const r = e.currentTarget.getBoundingClientRect(); const st = useAutoEdit.getState();
    openMenu(r.left, r.bottom, [
      ...STYLE_IDS.map((id) => ({ label: $t(({ calm: '穩', rhythm: '節奏', hype: '炸', velocity: '速度感', glitch: '故障', flash: '閃光', burst: '爆發' })[id]), checked: st.recipe === id, action: () => void applySettings(styleSettings(id)) })),
      ...st.myStyles.map((m) => ({ label: m.name, checked: st.recipe === `my:${m.id}`, action: () => void applySettings(myStyleSettings(m)) })),
    ]); };
  return <div className="aeb-panel">
    <div className="aeb-canvas-toolbar">
      <button className="tbtn" disabled={run.running} onClick={() => void generateAutoEdit(false)}><Plus size={14} />{$t('新增')}</button>
      <button className="tbtn" disabled={!takes.length} onClick={versions}>{takes.find((t) => t.id === take?.id)?.name ?? $t('版本')}<ChevronDown size={12} /></button>
      <span className="sep" /><button className="tbtn" disabled={!canUndo} title={$t('復原')} onClick={undo}><Undo2 size={14} /></button>
      <button className="tbtn" disabled={!canRedo} title={$t('重做')} onClick={redo}><Redo2 size={14} /></button>
      {plan && <span className="aeb-stat">{$t('鏡頭')} {plan.shots.length}</span>}
      {preparing && <span className="aeb-preparing">{$t('準備中…')}</span>}
      <span className="spacer" /><button className="tbtn" onClick={styles}>{$t('風格')}<ChevronDown size={12} /></button>
      <button className="tbtn" disabled={!board} onClick={reroll}><Dices size={14} />{$t('全部重抽')}</button>
      <button className="tbtn" onClick={() => window.dispatchEvent(new Event('ae-board-fit'))}>{$t('符合畫面')}</button>
    </div>
    {view && board && plan ? <BlockCanvas head={head} takeStart={start} seek={seek} />
      : <div className="aeb-empty">{error ?? (preparing ? $t('準備編排…') : $t('還沒產生'))}</div>}
  </div>;
}
