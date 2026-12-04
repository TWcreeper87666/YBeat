import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { $t, displayName } from '../../i18n';
import { useStore } from '../../store';
import { saveZoneStyle, useAutoEdit, type AeJointCard, type AeZone } from '../../engine/autoEditSettings';
import { aeSong, currentZones, editZones, songSource, zoneBeat } from '../../engine/autoEditApply';
import { applyTemplate, blockLocked, defaultJoint, filledZone, rerollZone, zoneSeeds, zoneTemplate, type BlockRow } from '../../engine/aeBlocks';
import { editZoneCells, useAeBoardEdit, type BoardSelection } from '../../engine/aeBoardEdit';
import { CommitNumber } from '../DragNumber';
import { Seg, Switch } from '../Toggle';
import { ALL_ANIM_TEMPLATES, ANIM_GROUPS, animDisplayName, templateName } from '../PopPicker';
import { SPEED_NAMES, SPEED_VARIANTS } from '../../engine/speedRamp';
import { beatVariantOf } from '../../engine/beatRemap';
import { fxCombo, usePrefs } from '../../prefs';
import { moduleGroups, previewModule, WeightList } from '../AutoEditPanel';
import { jointCutout, setJointCutout } from '../../engine/autoEditSettings';
import { jointSubjectSlots } from '../../engine/subjectPop';
import { MediaCutoutEditor } from '../CutoutEditor';
import { AnimMediaPicker } from '../AnimMediaPicker';
import { openPicker } from '../Library';
import { captureVideoFrameImage } from '../../engine/media';
import type { CutoutFix } from '../../engine/cutoutEdit';

type Sel = Extract<NonNullable<BoardSelection>, { kind: 'cell' | 'column' | 'joint' }>;
const line = (label: string, node: React.ReactNode) => <div className="ec-row" key={label}><div className="ec-left ec-plain">
  <span className="ec-label">{label}</span><div className="ec-node">{node}</div></div></div>;
const number = (value: number, onCommit: (value: number) => void, max = 100, suffix = '') =>
  <CommitNumber value={value} min={0} max={max} step={1} decimals={0} suffix={suffix} onCommit={onCommit} />;

export function BlockInspector({ selection }: { selection: Sel }) {
  const st = useAutoEdit(), board = useAeBoardEdit((s) => s.board);
  const plan = useAeBoardEdit((s) => s.plan);
  const view = useAeBoardEdit((s) => s.view);
  const prep = useAeBoardEdit((s) => s.prep);
  const modules = useStore((s) => s.modules);
  const animPresets = usePrefs((s) => s.animPresets);
  const [styleName, setStyleName] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [maskTab, setMaskTab] = useState(0);
  const [editingMask, setEditingMask] = useState<{ slotIdx: number; mediaId: string; time: number; fix: CutoutFix[]; commitOnClean: boolean } | null>(null);
  const song = aeSong(useStore.getState(), st);
  const jointCard = selection.kind === 'joint' ? song?.jointCards?.find((c) => c.id === selection.zoneId || c.zoneId === selection.zoneId) : undefined;
  const zone = currentZones().list.find((z) => z.id === (jointCard?.zoneId ?? selection.zoneId));
  if (!zone && !jointCard) return <div className="empty">{$t('分段已移除')}</div>;
  const block = zone ? filledZone(zone, zoneTemplate(st)) : undefined;
  const row = selection.kind === 'cell' ? selection.row as BlockRow : selection.kind === 'joint' ? 'joints' : 'all';
  const locked = row !== 'all' && (jointCard ? !!jointCard.locked || (!!zone && blockLocked(zone, row, board?.locks)) : !!zone && blockLocked(zone, row, board?.locks));
  const edit = (key: string, change: (old: AeZone) => AeZone) => {
    if (locked || !zone) return;
    void editZoneCells(() => editZones((list) => list.map((z) => z.id === zone.id ? change(z) : z)), key);
  };
  const patch = (key: string, value: unknown) => edit(key, (old) => ({ ...old, [key]: value }));
  const reroll = () => edit(row, (old) => rerollZone(old, row === 'all' ? 'all' : row === 'joints' ? 'all' : row));
  const toggleLock = () => zone && void editZoneCells(() => editZones((list) => list.map((z) => z.id !== zone.id ? z : {
    ...z, locks: z.locks?.includes(row) ? z.locks.filter((v) => v !== row) : [...(z.locks ?? []), row],
  })), row);
  const extraRemaps = modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat' && !beatVariantOf(m.id));
  const speedChoices: { id: string; label: string }[] = [
    ...SPEED_VARIANTS.map((v) => ({ id: v, label: $t(SPEED_NAMES[v]) })),
    ...extraRemaps.map((m) => ({ id: m.id, label: displayName(m.name) })),
  ];
  const animChoices: { id: string; label: string }[] = [
    ...ALL_ANIM_TEMPLATES.map((v) => ({ id: v, label: animDisplayName(v, animPresets) })),
    ...animPresets.map((p) => ({ id: `my:${p.id}`, label: p.name })),
  ];
  const rows: React.ReactNode[] = [];
  if (selection.kind === 'column' && zone) {
    rows.push(line($t('範圍'), `${zone.t0.toFixed(2)}–${zone.t1.toFixed(2)}s`));
    rows.push(line($t('套用風格到全部分段'), <button className="btn" onClick={() => void editZoneCells(() =>
      editZones((list) => list.map((z) => {
        const view = useAeBoardEdit.getState().view, source = view && songSource(useStore.getState(), view.song);
        const b = source && view ? zoneBeat(z.t0, source.beats, view.song.b) : 0;
        const kind = view?.music?.sections.find((section) => section.b0 <= b && b < section.b1)?.kind;
        return applyTemplate(z, zoneTemplate(st, kind === 'drop' ? 2 : kind === 'intro' ? 0 : 1), board?.locks);
      })), 'all')}>{$t('套用')}</button>));
    rows.push(line($t('另存風格'), <><input className="text-input" value={styleName} onChange={(e) => setStyleName(e.target.value)} />
      <button className="btn" disabled={!styleName.trim()} onClick={() => saveZoneStyle(styleName, zone)}>{$t('儲存')}</button></>));
    rows.push(line($t('給 AI 的指示'), <textarea className="text-input" defaultValue={zone.prompt ?? ''}
      onBlur={(e) => edit('all', (old) => ({ ...old, prompt: e.currentTarget.value.trim() || undefined }))} />));
  } else if (selection.kind === 'joint') {
    if (jointCard && song?.jointCards) {
      const cardEdit = (change: (old: AeJointCard) => AeJointCard) => {
        if (jointCard.locked) return;
        const apply = () => st.set({ song: { ...song, jointCards: song.jointCards!.map((c) => c.id === jointCard.id ? change(c) : c) } });
        if (jointCard.zoneId) void editZoneCells(apply, 'joints');
        else apply();
      };
      const slots = jointSubjectSlots(jointCard.pop, animPresets);
      const source = view && songSource(useStore.getState(), view.song);
      const beat = zone && source && view ? zoneBeat(zone.t0, source.beats, view.song.b) : null;
      const activePop = beat !== null ? plan?.pops.find((p) => Math.abs(p.b1 - beat) < 1e-3) : undefined;
      const openMask = async (slotIdx: number, mediaId: string, fix: CutoutFix[] = [], commitOnClean = false, time = 0) => {
        const media = useStore.getState().media.find((m) => m.id === mediaId);
        if (!media) return;
        if (media.kind === 'video') {
          const frame = await captureVideoFrameImage(media, time);
          if (frame) setEditingMask({ slotIdx, mediaId: frame.id, time: 0, fix, commitOnClean: true });
        } else setEditingMask({ slotIdx, mediaId, time, fix, commitOnClean });
      };
      const pickMask = (slotIdx: number, anchor: HTMLElement) => openPicker(anchor, $t('選擇素材'), (close) =>
        <AnimMediaPicker onPick={(id) => { close(); void openMask(slotIdx, id, [], true); }} />);
      if (slots.length) {
        const activeIdx = Math.min(maskTab, slots.length - 1);
        const cutout = jointCutout(jointCard, activeIdx);
        const plannedId = [activePop?.mediaId, ...(activePop?.extraMediaIds ?? [])][activeIdx];
        const planned = plannedId ? prep?.media.find((m) => m.id === plannedId) : undefined;
        const plannedRealId = planned && 'srcId' in planned && typeof planned.srcId === 'string' ? planned.srcId : plannedId?.split('@')[0];
        const current = cutout ?? (plannedRealId ? { mediaId: plannedRealId } : null);
        rows.push(line($t('遮罩'), <div className="aeb-inspector-masks">
          {slots.length > 1 && <div className="ae-mask-tabs" role="tablist" onPointerDown={(e) => e.stopPropagation()}>
            {slots.map((slot, idx) => (
              <button key={slot.key || idx} type="button" role="tab" aria-selected={idx === activeIdx}
                className={`ae-mask-tab ${idx === activeIdx ? 'on' : ''}`}
                onClick={() => setMaskTab(idx)}>
                <span>{$t('遮罩')} {idx + 1}</span>{jointCutout(jointCard, idx) && <small className="ae-mask-edited">{$t('自訂')}</small>}
              </button>
            ))}
          </div>}
          <div className="ae-lead-slot">
            <span className="ae-mask-name">{current ? useStore.getState().media.find((m) => m.id === current.mediaId)?.name ?? current.mediaId : $t('選擇素材')}</span>
            <div className="ae-mask-actions">
              <button className="btn" disabled={!!jointCard.locked} onClick={(e) => pickMask(activeIdx, e.currentTarget)}>{$t('選擇素材')}</button>
              <button className="btn" disabled={!!jointCard.locked || !current} onClick={() => current && void openMask(activeIdx, current.mediaId, cutout?.fix ?? [], false, cutout?.time ?? (planned && 'from' in planned && typeof planned.from === 'number' ? planned.from : 0))}>{$t('修正遮罩')}</button>
              <button className="btn" disabled={!!jointCard.locked || !cutout} onClick={() => cardEdit((old) => setJointCutout(old, activeIdx, null))}>{$t('清除')}</button>
            </div>
          </div>
        </div>));
      }
      if (editingMask) rows.push(createPortal(<MediaCutoutEditor key="mask-editor" mediaId={editingMask.mediaId} time={editingMask.time}
        init={editingMask.fix} commitOnClean={editingMask.commitOnClean}
        onCommit={(fix) => cardEdit((old) => setJointCutout(old, editingMask.slotIdx, { mediaId: editingMask.mediaId, ...(editingMask.time ? { time: editingMask.time } : {}), ...(fix.length ? { fix } : {}) }))}
        onClose={() => setEditingMask(null)} />, document.body));
      const animWeight = (id: string, label: string) => <label key={id}>{label}
        {number(jointCard.pop[id] ?? 0, (weight) => cardEdit((old) => ({ ...old, pop: { ...old.pop, [id]: weight } })), 10)}</label>;
      rows.push(line($t('動畫'), <div className="aeb-weight-list aeb-weight-groups">
        {ANIM_GROUPS.map((group) => <details key={group.id} open={group.items.some((id) => (jointCard.pop[id] ?? 0) > 0)}>
          <summary>{group.label()}</summary>{group.items.map((id) => animWeight(id, templateName(id)!))}</details>)}
        {!!animPresets.length && <details open={animPresets.some((preset) => (jointCard.pop[`my:${preset.id}`] ?? 0) > 0)}>
          <summary>{$t('我的動畫')}</summary>{animPresets.map((preset) => animWeight(`my:${preset.id}`, preset.name))}</details>}
      </div>));
      rows.push(line($t('進場變速'), <div className="aeb-weight-list aeb-weight-groups">
        <details open={SPEED_VARIANTS.some((id) => (jointCard.speed[id] ?? 0) > 0)}><summary>{$t('進場變速')}</summary>
          {speedChoices.filter(({ id }) => SPEED_VARIANTS.includes(id as typeof SPEED_VARIANTS[number])).map(({ id, label }) => <label key={id}>{label}
            {number(jointCard.speed[id] ?? 0, (weight) => cardEdit((old) => ({ ...old, speed: { ...old.speed, [id]: weight } })), 10)}</label>)}</details>
        {!!extraRemaps.length && <details open={extraRemaps.some((m) => (jointCard.speed[m.id] ?? 0) > 0)}><summary>{$t('變速')}</summary>
          {extraRemaps.map((m) => <label key={m.id}>{displayName(m.name)}
            {number(jointCard.speed[m.id] ?? 0, (weight) => cardEdit((old) => ({ ...old, speed: { ...old.speed, [m.id]: weight } })), 10)}</label>)}</details>}
      </div>));
      rows.push(line($t('鎖住'), <Switch v={!!jointCard.locked} on={(on) => {
        const apply = () => st.set({ song: { ...song, jointCards: song.jointCards!.map((c) => c.id === jointCard.id ? { ...c, locked: on ? true : undefined } : c) } });
        if (jointCard.zoneId) void editZoneCells(apply, 'joints');
        else apply();
      }} />));
    } else if (zone) {
      const joint = song?.joints?.[zone.id] ?? { ...defaultJoint(st.popVariants), seed: zoneSeeds(zone.id).cuts };
      const jointEdit = (change: (old: typeof joint) => typeof joint) => {
        if (!song || joint.locked) return;
        void editZoneCells(() => st.set({ song: { ...song, joints: { ...song.joints, [zone.id]: change(joint) } } }), 'joints');
      };
      rows.push(line($t('啟用'), <Switch v={joint.on} on={(on) => jointEdit((old) => ({ ...old, on }))} />));
      rows.push(line($t('動畫'), <div className="aeb-weight-list">{animChoices.map(({ id, label }) => <label key={id}>{label}
        {number(joint.pop[id] ?? 0, (weight) => jointEdit((old) => ({ ...old, pop: { ...old.pop, [id]: weight } })), 10)}</label>)}</div>));
      rows.push(line($t('進場變速'), <div className="aeb-weight-list">{speedChoices.map(({ id, label }) => <label key={id}>{label}
        {number(joint.speed[id] ?? 0, (weight) => jointEdit((old) => ({ ...old, speed: { ...old.speed, [id]: weight } })), 10)}</label>)}</div>));
      rows.push(line($t('鎖住'), <Switch v={!!joint.locked} on={(on) => {
        if (!song) return;
        void editZoneCells(() => st.set({ song: { ...song, joints: { ...song.joints, [zone.id]: { ...joint, locked: on ? true : undefined } } } }), 'joints');
      }} />));
    }
  } else if (block && row === 'cuts') {
    rows.push(line($t('模式'), <Seg value={block.cuts.mode} on={(mode) => patch('cuts', { ...block.cuts, mode })}
      opts={[{ v: 'beats', label: $t('每 N 拍') }, { v: 'energy', label: $t('能量') }, { v: 'drum', label: $t('鼓點') }]} />));
    if (block.cuts.mode === 'beats') rows.push(line($t('拍數'), number(block.cuts.beats ?? 2, (beats) => patch('cuts', { ...block.cuts, beats: Math.max(1, beats) }), 32)));
    rows.push(line($t('變化'), number(Math.round(block.cuts.jitter * 100), (v) => patch('cuts', { ...block.cuts, jitter: v / 100 }), 100, '%')));
  } else if (block && row === 'tr') {
    rows.push(line($t('頻率'), number(Math.round(block.tr.rate * 100), (v) => patch('tr', { ...block.tr, rate: v / 100 }), 100, '%')));
    rows.push(line($t('長度'), number(block.tr.beats ?? st.params.transitionBeats, (v) => patch('tr', { ...block.tr, beats: v }), 8, $t('拍'))));
    rows.push(<WeightList key="weights" groups={moduleGroups('transition', modules.filter((m) => m.kind === 'transition'))}
      weight={(id) => block.tr.w[id] ?? block.tr.w['*'] ?? 0} setW={(ids, weight) => patch('tr', { ...block.tr, w: { ...block.tr.w, ...Object.fromEntries(ids.map((id) => [id, weight])) } })}
      open={open} toggle={(id) => setOpen((prior) => { const next = new Set(prior); if (next.has(id)) next.delete(id); else next.add(id); return next; })} onPick={previewModule} />);
  } else if (block && row === 'speed') {
    rows.push(line($t('頻率'), number(Math.round(block.speed.rate * 100), (v) => patch('speed', { ...block.speed, rate: v / 100 }), 100, '%')));
    rows.push(line($t('強度'), number(Math.round(block.speed.intensity * 100), (v) => patch('speed', { ...block.speed, intensity: v / 100 }), 100, '%')));
    rows.push(line($t('種類'), <div className="aeb-weight-list">{speedChoices.map(({ id, label }) => <label key={id}>{label}
      {number(block.speed.w[id] ?? 0, (weight) => patch('speed', { ...block.speed, w: { ...block.speed.w, [id]: weight } }), 10)}</label>)}</div>));
  } else if (block && row.startsWith('fx:')) {
    const id = row.slice(3), rule = block.fx.find((r) => r.moduleId === id);
    rows.push(line($t('特效'), displayName(modules.find((m) => m.id === id)?.name ?? fxCombo(id)?.name ?? id)));
    rows.push(line($t('啟用'), <Switch v={!!rule} on={(on) => patch('fx', on ? [...block.fx, { moduleId: id, when: 'beat', chance: 1 }] : block.fx.filter((r) => r.moduleId !== id))} />));
    if (rule) {
      rows.push(line($t('時機'), <select className="select" value={rule.when} onChange={(e) => patch('fx', block.fx.map((r) => r.moduleId === id ? { ...r, when: e.target.value } : r))}>
        {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}</select>));
      rows.push(line($t('機率'), number(Math.round(rule.chance * 100), (v) => patch('fx', block.fx.map((r) => r.moduleId === id ? { ...r, chance: v / 100 } : r)), 100, '%')));
    }
  } else if (row === 'shots' && zone) {
    const view = useAeBoardEdit.getState().view, source = view && songSource(useStore.getState(), view.song);
    const a = source ? zoneBeat(zone.t0, source.beats, view!.song.b) : 0, b = source ? zoneBeat(zone.t1, source.beats, view!.song.b) : 0;
    rows.push(line($t('素材'), `${useAeBoardEdit.getState().plan?.shots.filter((s) => s.b0 >= a && s.b0 < b).length ?? 0} ${$t('鏡頭')}`));
  }
  if (selection.kind !== 'joint' && zone) {
    rows.push(line($t('重抽'), <button className="btn" disabled={locked} onClick={reroll}>{$t('重抽')}</button>));
    rows.push(line($t('鎖住'), <Switch v={!!zone.locks?.includes(row)} on={() => toggleLock()} />));
  }
  return <div className="ec plain aeb-inspector"><div className="ec-row ec-header"><div className="ec-left"><div className="ec-title">
    <span className="ae-role">{selection.kind === 'joint' ? $t('段落進場') : selection.kind === 'column' ? $t('分段') : $t(row.split(':')[0])}</span>
    <span className="ec-name">{zone ? `${Math.round(zone.t0 * 10) / 10}–${Math.round(zone.t1 * 10) / 10}s` : (jointCard?.name || $t('未連線'))}</span></div></div></div>{rows}</div>;
}
