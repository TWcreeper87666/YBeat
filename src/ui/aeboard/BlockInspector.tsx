import React, { useState } from 'react';
import { $t, displayName } from '../../i18n';
import { useStore } from '../../store';
import { saveZoneStyle, useAutoEdit, type AeZone } from '../../engine/autoEditSettings';
import { aeSong, currentZones, editZones, songSource, zoneBeat } from '../../engine/autoEditApply';
import { applyTemplate, blockLocked, defaultJoint, filledZone, rerollZone, zoneSeeds, zoneTemplate, type BlockRow } from '../../engine/aeBlocks';
import { editZoneCells, useAeBoardEdit, type BoardSelection } from '../../engine/aeBoardEdit';
import { CommitNumber } from '../DragNumber';
import { Seg, Switch } from '../Toggle';
import { POP_ORDER, animName } from '../PopPicker';
import { SPEED_NAMES, SPEED_VARIANTS } from '../../engine/speedRamp';
import { moduleGroups, previewModule, WeightList } from '../AutoEditPanel';

type Sel = Extract<NonNullable<BoardSelection>, { kind: 'cell' | 'column' | 'joint' }>;
const line = (label: string, node: React.ReactNode) => <div className="ec-row" key={label}><div className="ec-left ec-plain">
  <span className="ec-label">{label}</span><div className="ec-node">{node}</div></div></div>;
const number = (value: number, onCommit: (value: number) => void, max = 100, suffix = '') =>
  <CommitNumber value={value} min={0} max={max} step={1} decimals={0} suffix={suffix} onCommit={onCommit} />;

export function BlockInspector({ selection }: { selection: Sel }) {
  const st = useAutoEdit(), board = useAeBoardEdit((s) => s.board);
  const modules = useStore((s) => s.modules);
  const [styleName, setStyleName] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const zone = currentZones().list.find((z) => z.id === selection.zoneId);
  if (!zone) return <div className="empty">{$t('分段已移除')}</div>;
  const block = filledZone(zone, zoneTemplate(st));
  const row = selection.kind === 'cell' ? selection.row as BlockRow : selection.kind === 'joint' ? 'joints' : 'all';
  const locked = row !== 'all' && blockLocked(zone, row, board?.locks);
  const edit = (key: string, change: (old: AeZone) => AeZone) => {
    if (locked) return;
    void editZoneCells(() => editZones((list) => list.map((z) => z.id === zone.id ? change(z) : z)), key);
  };
  const patch = (key: string, value: unknown) => edit(key, (old) => ({ ...old, [key]: value }));
  const reroll = () => edit(row, (old) => rerollZone(old, row === 'all' ? 'all' : row === 'joints' ? 'all' : row));
  const toggleLock = () => void editZoneCells(() => editZones((list) => list.map((z) => z.id !== zone.id ? z : {
    ...z, locks: z.locks?.includes(row) ? z.locks.filter((v) => v !== row) : [...(z.locks ?? []), row],
  })), row);
  const rows: React.ReactNode[] = [];
  if (selection.kind === 'column') {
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
    const song = aeSong(useStore.getState(), st), joint = song?.joints?.[zone.id] ?? { ...defaultJoint(st.popVariants), seed: zoneSeeds(zone.id).cuts };
    const jointEdit = (change: (old: typeof joint) => typeof joint) => {
      if (!song || joint.locked) return;
      void editZoneCells(() => st.set({ song: { ...song, joints: { ...song.joints, [zone.id]: change(joint) } } }), 'joints');
    };
    rows.push(line($t('啟用'), <Switch v={joint.on} on={(on) => jointEdit((old) => ({ ...old, on }))} />));
    rows.push(line($t('動畫'), <div className="aeb-weight-list">{POP_ORDER.map((v) => <label key={v}>{animName(v)}
      {number(joint.pop[v] ?? 0, (weight) => jointEdit((old) => ({ ...old, pop: { ...old.pop, [v]: weight } })), 10)}</label>)}</div>));
    rows.push(line($t('進場變速'), <div className="aeb-weight-list">{(['hitRamp', 'tapeStop', 'whooshRamp'] as const).map((v) => <label key={v}>{$t(SPEED_NAMES[v])}
      {number(joint.speed[v] ?? 0, (weight) => jointEdit((old) => ({ ...old, speed: { ...old.speed, [v]: weight } })), 10)}</label>)}</div>));
    rows.push(line($t('鎖住'), <Switch v={!!joint.locked} on={(on) => {
      if (!song) return;
      void editZoneCells(() => st.set({ song: { ...song, joints: { ...song.joints, [zone.id]: { ...joint, locked: on ? true : undefined } } } }), 'joints');
    }} />));
  } else if (row === 'cuts') {
    rows.push(line($t('模式'), <Seg value={block.cuts.mode} on={(mode) => patch('cuts', { ...block.cuts, mode })}
      opts={[{ v: 'beats', label: $t('每 N 拍') }, { v: 'energy', label: $t('能量') }, { v: 'drum', label: $t('鼓點') }]} />));
    if (block.cuts.mode === 'beats') rows.push(line($t('拍數'), number(block.cuts.beats ?? 2, (beats) => patch('cuts', { ...block.cuts, beats: Math.max(1, beats) }), 32)));
    rows.push(line($t('變化'), number(Math.round(block.cuts.jitter * 100), (v) => patch('cuts', { ...block.cuts, jitter: v / 100 }), 100, '%')));
  } else if (row === 'tr') {
    rows.push(line($t('頻率'), number(Math.round(block.tr.rate * 100), (v) => patch('tr', { ...block.tr, rate: v / 100 }), 100, '%')));
    rows.push(line($t('長度'), number(block.tr.beats ?? st.params.transitionBeats, (v) => patch('tr', { ...block.tr, beats: v }), 8, $t('拍'))));
    rows.push(<WeightList key="weights" groups={moduleGroups('transition', modules.filter((m) => m.kind === 'transition'))}
      weight={(id) => block.tr.w[id] ?? block.tr.w['*'] ?? 0} setW={(ids, weight) => patch('tr', { ...block.tr, w: { ...block.tr.w, ...Object.fromEntries(ids.map((id) => [id, weight])) } })}
      open={open} toggle={(id) => setOpen((prior) => { const next = new Set(prior); if (next.has(id)) next.delete(id); else next.add(id); return next; })} onPick={previewModule} />);
  } else if (row === 'speed') {
    rows.push(line($t('頻率'), number(Math.round(block.speed.rate * 100), (v) => patch('speed', { ...block.speed, rate: v / 100 }), 100, '%')));
    rows.push(line($t('強度'), number(Math.round(block.speed.intensity * 100), (v) => patch('speed', { ...block.speed, intensity: v / 100 }), 100, '%')));
    rows.push(line($t('種類'), <div className="aeb-weight-list">{SPEED_VARIANTS.map((v) => <label key={v}>{$t(SPEED_NAMES[v])}
      {number(block.speed.w[v] ?? 0, (weight) => patch('speed', { ...block.speed, w: { ...block.speed.w, [v]: weight } }), 10)}</label>)}</div>));
  } else if (row.startsWith('fx:')) {
    const id = row.slice(3), rule = block.fx.find((r) => r.moduleId === id);
    rows.push(line($t('特效'), displayName(modules.find((m) => m.id === id)?.name ?? id)));
    rows.push(line($t('啟用'), <Switch v={!!rule} on={(on) => patch('fx', on ? [...block.fx, { moduleId: id, when: 'beat', chance: 1 }] : block.fx.filter((r) => r.moduleId !== id))} />));
    if (rule) {
      rows.push(line($t('時機'), <select className="select" value={rule.when} onChange={(e) => patch('fx', block.fx.map((r) => r.moduleId === id ? { ...r, when: e.target.value } : r))}>
        {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}</select>));
      rows.push(line($t('機率'), number(Math.round(rule.chance * 100), (v) => patch('fx', block.fx.map((r) => r.moduleId === id ? { ...r, chance: v / 100 } : r)), 100, '%')));
    }
  } else if (row === 'shots') {
    const view = useAeBoardEdit.getState().view, source = view && songSource(useStore.getState(), view.song);
    const a = source ? zoneBeat(zone.t0, source.beats, view!.song.b) : 0, b = source ? zoneBeat(zone.t1, source.beats, view!.song.b) : 0;
    rows.push(line($t('素材'), `${useAeBoardEdit.getState().plan?.shots.filter((s) => s.b0 >= a && s.b0 < b).length ?? 0} ${$t('鏡頭')}`));
  }
  if (selection.kind !== 'joint') {
    rows.push(line($t('重抽'), <button className="btn" disabled={locked} onClick={reroll}>{$t('重抽')}</button>));
    rows.push(line($t('鎖住'), <Switch v={!!zone.locks?.includes(row)} on={() => toggleLock()} />));
  }
  return <div className="ec plain aeb-inspector"><div className="ec-row ec-header"><div className="ec-left"><div className="ec-title">
    <span className="ae-role">{selection.kind === 'joint' ? $t('段落進場') : selection.kind === 'column' ? $t('分段') : $t(row.split(':')[0])}</span>
    <span className="ec-name">{Math.round(zone.t0 * 10) / 10}–{Math.round(zone.t1 * 10) / 10}s</span></div></div></div>{rows}</div>;
}
