import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Dices, Lock, MoreHorizontal, Unlock } from 'lucide-react';
import { $t, displayName } from '../../i18n';
import { useStore, uid } from '../../store';
import { useSession } from '../../sessionStore';
import { useAutoEdit, saveZoneStyle, type AeZone } from '../../engine/autoEditSettings';
import { currentZones, editZones, songSource, zoneBeat, zoneTime } from '../../engine/autoEditApply';
import { applyTemplate, blockLocked, defaultJoint, deleteZone, filledZone, mergeZone, rerollZone, splitZone, zoneTemplate, type BlockRow } from '../../engine/aeBlocks';
import { editBoard, editZoneCells, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { pickBoardShot } from '../../engine/aeSwap';
import { pinBoardShot } from './trackLayout';
import { beatSeconds, beatTimelineTime, timelineTimeBeat } from './beatView';
import { blocksOf } from '../../engine/takes';
import { useTakeScope } from '../takeScope';
import { openShotFocus } from '../LeadDialog';
import { openMenu, useLayout } from '../uiStore';
import { dragPan } from '../middlePan';
import { thumbOf, peaksOf, peaksPerSecOf, useMediaCache } from '../../engine/mediaCache';
import { CommitNumber } from '../DragNumber';
import { Seg, Switch } from '../Toggle';
import { SPEED_NAMES, SPEED_VARIANTS } from '../../engine/speedRamp';
import { animName } from '../PopPicker';
import { revealMedia } from '../Dock';

const CARD = 360, JOINT = 220, GAP = 30, STEP = CARD + JOINT + GAP * 2;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const num = (value: number, commit: (v: number) => void, max = 100) =>
  <CommitNumber variant="text" value={Math.round(value)} min={0} max={max} step={1} decimals={0} suffix="%" onCommit={commit} />;

function CommitRange({ value, commit, label }: { value: number; commit: (v: number) => void; label: string }) {
  const [preview, setPreview] = useState(value);
  const draft = useRef(value);
  const committed = useRef(value);
  useEffect(() => { setPreview(value); draft.current = value; committed.current = value; }, [value]);
  const finish = () => { if (Math.abs(draft.current - committed.current) > 1e-6) {
    committed.current = draft.current; commit(draft.current);
  } };
  return <input aria-label={label} type="range" min="0" max="100" step="1" value={preview}
    onChange={(e) => { draft.current = +e.target.value; setPreview(draft.current); }}
    onPointerUp={finish} onKeyUp={finish} onBlur={finish} />;
}

function WeightRows({ values, names, change, remove }: { values: Record<string, number>; names: (id: string) => string;
  change: (id: string, value: number) => void; remove: (id: string) => void }) {
  const total = Object.values(values).reduce((sum, v) => sum + Math.max(0, v), 0);
  const setPercent = (id: string, percent: number) => {
    const other = total - (values[id] ?? 0), fraction = Math.max(0, Math.min(1, percent / 100));
    change(id, other ? Math.min(100, other * fraction / Math.max(.001, 1 - fraction)) : fraction * 10);
  };
  return <div className="aeb-canvas-weights">{Object.entries(values).filter(([, v]) => v > 0).map(([id, v]) =>
    <div className="aeb-canvas-weight" key={id} onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY,
      [{ label: $t('加到所有分段'), action: () => void editZoneCells(() => editZones((list) => list.map((z) => {
        const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
        const row = useStore.getState().modules.find((m) => m.id === id)?.kind === 'transition' ? 'tr' : 'speed';
        if (blockLocked(z, row, useAeBoardEdit.getState().board?.locks)) return z;
        return row === 'tr' ? { ...z, tr: { ...block.tr, w: { ...block.tr.w, [id]: v } } }
          : { ...z, speed: { ...block.speed, w: { ...block.speed.w, [id]: v } } };
      })), 'all') }]); }}>
      <span title={names(id)}>{names(id)}</span>
      <CommitRange label={names(id)} value={total ? v / total * 100 : 0} commit={(n) => setPercent(id, n)} />
      <CommitNumber variant="text" value={Math.round(total ? v / total * 100 : 0)} min={0} max={100} step={1} decimals={0} suffix="%" onCommit={(n) => setPercent(id, n)} />
      <button title={$t('刪除')} onClick={() => remove(id)}>×</button>
    </div>)}</div>;
}

function ZoneCard({ zone, index, active, head, takeStart, seek }: { zone: AeZone; index: number; active: boolean;
  head: number; takeStart: number; seek: (b: number) => void }) {
  useMediaCache((s) => s.entries);
  const st = useAutoEdit();
  const { board, plan, view, selection, select } = useAeBoardEdit();
  const modules = useStore((s) => s.modules);
  const source = view && songSource(useStore.getState(), view.song);
  const block = filledZone(zone, zoneTemplate(st));
  const b0 = source && view ? zoneBeat(zone.t0, source.beats, view.song.b) : 0;
  const b1 = source && view ? zoneBeat(zone.t1, source.beats, view.song.b) : 0;
  const shots = plan?.shots.filter((s) => s.b0 >= b0 - 1e-5 && s.b0 < b1 - 1e-5) ?? [];
  const selected = selection?.kind === 'column' && selection.zoneId === zone.id || selection?.kind === 'zone' && selection.id === zone.id;
  const locked = (row: BlockRow | 'all') => blockLocked(zone, row as BlockRow, board?.locks);
  const edit = (row: string, change: (z: AeZone) => AeZone) => {
    if (locked(row as BlockRow)) return;
    void editZoneCells(() => editZones((list) => list.map((z) => z.id === zone.id ? change(z) : z)), row);
  };
  const patch = (row: 'cuts' | 'tr' | 'speed' | 'fx', value: AeZone[typeof row]) => edit(row, (z) => ({ ...z, [row]: value }));
  const roll = (row: BlockRow | 'all', all = false) => void editZoneCells(() => editZones((list) => list.map((z) =>
    (all || z.id === zone.id) ? rerollZone(z, row === 'joints' ? 'all' : row, board?.locks) : z)), row);
  const lock = (row: BlockRow | 'all') => void editZoneCells(() => editZones((list) => list.map((z) => z.id !== zone.id ? z :
    { ...z, locks: z.locks?.includes(row) ? z.locks.filter((v) => v !== row) : [...(z.locks ?? []), row] })), row);
  const field = (row: BlockRow, label: string, body: React.ReactNode) => <section className={`aeb-canvas-field ${locked(row) ? 'locked' : ''}`}
    data-ae-zone={zone.id} data-ae-row={row} onClick={() => select({ kind: 'cell', zoneId: zone.id, row })}>
    <header><strong>{$t(label)}</strong><span className="spacer" />
      <button title={$t(locked(row) ? '解鎖' : '鎖住')} onClick={(e) => { e.stopPropagation(); lock(row); }}>{locked(row) ? <Lock size={13} /> : <Unlock size={13} />}</button>
      <button title={$t('重抽')} disabled={locked(row)} onClick={(e) => { e.stopPropagation(); roll(row, e.shiftKey); }}><Dices size={13} /></button></header>{body}</section>;
  const name = (id: string) => displayName(modules.find((m) => m.id === id)?.name ?? id);
  const weights = (row: 'tr' | 'speed') => <WeightRows values={block[row].w} names={row === 'tr' ? name : (id) => $t(SPEED_NAMES[id as keyof typeof SPEED_NAMES] ?? id)}
    change={(id, v) => patch(row, { ...block[row], w: { ...block[row].w, [id]: v } })}
    remove={(id) => { const w = { ...block[row].w }; delete w[id as keyof typeof w]; patch(row, { ...block[row], w }); }} />;
  const menu = (e: React.MouseEvent) => {
    e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect();
    openMenu(r.left, r.bottom, [
      { label: $t('在播放頭切開'), disabled: locked('all'), action: () => split() },
      { label: $t('跟下一段合併'), disabled: locked('all') || !currentZones().list[index + 1], action: () => merge() },
      { label: $t('刪除'), disabled: index === 0 || locked('all'), action: () => remove() },
      { separator: true },
      { label: $t('套用風格'), action: () => void editZoneCells(() => editZones((list) => list.map((z) => z.id === zone.id ?
        applyTemplate(z, zoneTemplate(st), board?.locks) : z)), 'all') },
      { label: $t('另存風格'), action: () => { const n = window.prompt($t('風格名稱')); if (n?.trim()) saveZoneStyle(n.trim(), zone); } },
      { label: $t('給 AI 的指示'), action: () => { const p = window.prompt($t('給 AI 的指示'), zone.prompt ?? ''); if (p !== null) edit('all', (z) => ({ ...z, prompt: p || undefined })); } },
    ]);
  };
  const split = () => {
    if (!source || !view) return;
    const t = zoneTime(head, source.beats, view.song.b);
    if (t <= zone.t0 + .1 || t >= zone.t1 - .1) return;
    const id = uid();
    void editZoneCells(() => editZones((list) => splitZone(list, zone.id, t, id)), 'cuts');
  };
  const merge = () => void editZoneCells(() => editZones((list) => mergeZone(list, zone.id)), 'cuts');
  const remove = () => { if (index > 0) void editZoneCells(() => editZones((list) => deleteZone(list, zone.id)), 'cuts'); };
  return <article className={`aeb-canvas-card ${active ? 'playing' : ''} ${selected ? 'selected' : ''} ${locked('all') ? 'locked' : ''}`}
    data-ae-zone={zone.id} data-ae-row="auto" style={{ left: index * STEP, width: CARD }}>
    <header className="aeb-canvas-card-title" onClick={() => select({ kind: 'column', zoneId: zone.id })}>
      <strong>{String.fromCharCode(65 + index)} {$t(index === 0 ? '前奏' : '分段')}</strong>
      <span>{clock(zone.t0)}–{clock(zone.t1)} · {Math.round(b1 - b0)} {$t('拍')}</span><span className="spacer" />
      <button title={$t(locked('all') ? '解鎖' : '鎖住')} onClick={(e) => { e.stopPropagation(); lock('all'); }}>{locked('all') ? <Lock size={14} /> : <Unlock size={14} />}</button>
      <button title={$t('重抽')} disabled={locked('all')} onClick={(e) => { e.stopPropagation(); roll('all'); }}><Dices size={14} /></button>
      <button title={$t('更多')} onClick={menu}><MoreHorizontal size={16} /></button></header>
    {field('shots', '鏡頭', <div className="aeb-canvas-shots">{shots.map((shot) => {
      const media = view?.media.find((m) => m.id === shot.mediaId), pin = board?.shots.find((s) => Math.abs(s.b0 - shot.b0) < 1e-5);
      return <button key={shot.b0} className={`aeb-shot ${head >= shot.b0 && head < shot.b1 ? 'playing' : ''} ${selection?.kind === 'shot' && selection.beats.includes(shot.b0) ? 'selected' : ''}`}
        data-b0={shot.b0} title={media?.name ?? shot.mediaId} onClick={(e) => { e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] }); seek(shot.b0); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] });
          openMenu(e.clientX, e.clientY, [
            { label: $t('換一個'), disabled: locked('shots'), action: () => { if (!board || !source || !view) return; const pick = pickBoardShot(plan!.shots, plan!.shots.indexOf(shot), view.media,
              beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0), st.direction);
              if (pick) void editBoard(pinBoardShot(board, shot.b0, pick.mediaId, pick.in)); } },
            { label: $t(pin ? '解除固定' : '固定'), disabled: locked('shots'), action: () => { if (board) void editBoard(pin ? { ...board, shots: board.shots.filter((s) => s.b0 !== shot.b0) }
              : pinBoardShot(board, shot.b0, shot.mediaId, shot.in)); } },
            { label: $t('對焦'), disabled: locked('shots'), action: () => openShotFocus({ b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId, start: pin?.in ?? shot.in, focus: pin?.focus }) },
            { label: $t('在素材分頁顯示'), action: () => revealMedia(media?.srcId ?? media?.id ?? shot.mediaId) },
          ]); }}>
        {thumbOf(media) && <img src={thumbOf(media)} alt="" />}{pin && <span className="pin">📌</span>}
        <small>{clock(beatSeconds(source!, shot.b1) - beatSeconds(source!, shot.b0))}</small></button>;
    })}</div>)}
    {field('cuts', '切點', <div className="aeb-canvas-control"><Seg value={block.cuts.mode} on={(mode) => patch('cuts', { ...block.cuts, mode })}
      opts={[{ v: 'beats', label: $t('每 N 拍') }, { v: 'energy', label: $t('能量') }, { v: 'drum', label: $t('鼓點') }]} />
      {block.cuts.mode === 'beats' && <CommitNumber variant="text" value={block.cuts.beats ?? 2} min={1} max={32} step={1} decimals={0}
        onCommit={(beats) => patch('cuts', { ...block.cuts, beats })} />}
      <label>{$t('變化')} {num(block.cuts.jitter * 100, (v) => patch('cuts', { ...block.cuts, jitter: v / 100 }))}</label></div>)}
    {field('tr', '轉場', <><div className="aeb-canvas-control"><label>{$t('頻率')} {num(block.tr.rate * 100, (v) => patch('tr', { ...block.tr, rate: v / 100 }))}</label></div>{weights('tr')}</>)}
    {field('speed', '變速', <><div className="aeb-canvas-control"><label>{$t('頻率')} {num(block.speed.rate * 100, (v) => patch('speed', { ...block.speed, rate: v / 100 }))}</label>
      <label>{$t('強度')} {num(block.speed.intensity * 100, (v) => patch('speed', { ...block.speed, intensity: v / 100 }))}</label></div>{weights('speed')}</>)}
    {field('fx', '特效', <div className="aeb-canvas-fx">{block.fx.map((fx) => <div key={fx.moduleId} data-ae-zone={zone.id} data-ae-row={`fx:${fx.moduleId}`}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ label: $t('加到所有分段'), action: () =>
        void editZoneCells(() => editZones((list) => list.map((z) => blockLocked(z, 'fx', board?.locks) ? z :
          { ...z, fx: [...filledZone(z, zoneTemplate(useAutoEdit.getState())).fx.filter((r) => r.moduleId !== fx.moduleId), { ...fx }] })), 'fx') }]); }}>
      <span>{name(fx.moduleId)}</span><select value={fx.when} onChange={(e) => patch('fx', block.fx.map((r) => r === fx ? { ...r, when: e.target.value as typeof r.when } : r))}>
        {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}</select>
      {num(fx.chance * 100, (v) => patch('fx', block.fx.map((r) => r === fx ? { ...r, chance: v / 100 } : r)))}
      <button title={$t('刪除')} onClick={() => patch('fx', block.fx.filter((r) => r !== fx))}>×</button></div>)}</div>)}
  </article>;
}

function JointWeights({ values, name, change, disabled }: { values: Record<string, number>; name: (id: string) => string;
  change: (next: Record<string, number>) => void; disabled: boolean }) {
  const total = Object.values(values).reduce((sum, v) => sum + Math.max(0, v), 0);
  const setPercent = (id: string, percent: number) => {
    const other = total - (values[id] ?? 0), fraction = Math.max(0, Math.min(1, percent / 100));
    change({ ...values, [id]: other ? Math.min(100, other * fraction / Math.max(.001, 1 - fraction)) : fraction * 10 });
  };
  return <div className="aeb-canvas-weights">{Object.entries(values).filter(([, v]) => v > 0).map(([id, v]) =>
    <div className="aeb-canvas-weight" key={id}>
      <span title={name(id)}>{name(id)}</span>
      <CommitRange label={name(id)} value={total ? v / total * 100 : 0} commit={(n) => !disabled && setPercent(id, n)} />
      <CommitNumber variant="text" value={Math.round(total ? v / total * 100 : 0)} min={0} max={100} step={1} decimals={0} suffix="%"
        onCommit={(n) => !disabled && setPercent(id, n)} />
      <button title={$t('移除')} disabled={disabled} onClick={() => { const next = { ...values }; delete next[id]; change(next); }}>×</button>
    </div>)}</div>;
}

function JointCard({ zone, index }: { zone: AeZone; index: number }) {
  const st = useAutoEdit();
  const select = useAeBoardEdit((s) => s.select);
  const joint = st.song?.joints?.[zone.id] ?? defaultJoint(st.popVariants);
  const change = (next: typeof joint) => { const song = useAutoEdit.getState().song;
    if (song && !joint.locked && !blockLocked(zone, 'joints', useAeBoardEdit.getState().board?.locks)) void editZoneCells(() =>
    useAutoEdit.getState().set({ song: { ...song, joints: { ...song.joints, [zone.id]: next } } }), 'joints'); };
  const lock = () => { const song = useAutoEdit.getState().song; if (song) void editZoneCells(() =>
    useAutoEdit.getState().set({ song: { ...song, joints: { ...song.joints, [zone.id]: { ...joint, locked: joint.locked ? undefined : true } } } }), 'joints'); };
  return <article className={'aeb-canvas-joint ' + (joint.locked ? 'locked' : '')} data-ae-zone={zone.id} data-ae-row="joints"
    onClick={() => select({ kind: 'joint', zoneId: zone.id })}
    style={{ left: index * STEP - JOINT - GAP, width: JOINT }}>
    <header>{$t('邊界')}<span className="spacer" /><button title={$t(joint.locked ? '解鎖' : '鎖定')} onClick={lock}>{joint.locked ? <Lock size={12} /> : <Unlock size={12} />}</button>
      <button title={$t('重骰')} disabled={joint.locked} onClick={() => change({ ...joint, seed: Math.random() * 0x100000000 >>> 0 })}><Dices size={12} /></button></header>
    <Switch v={joint.on} on={(on) => change({ ...joint, on })} />
    <strong>{$t('跳出動畫')}</strong>
    <JointWeights values={joint.pop} name={(id) => animName(id as Parameters<typeof animName>[0])} disabled={!!joint.locked}
      change={(pop) => change({ ...joint, pop: pop as typeof joint.pop })} />
    <strong>{$t('邊界變速')}</strong>
    <JointWeights values={joint.speed} name={(id) => $t(SPEED_NAMES[id as keyof typeof SPEED_NAMES] ?? id)} disabled={!!joint.locked}
      change={(speed) => change({ ...joint, speed: speed as typeof joint.speed })} />
  </article>;
}

export function BlockCanvas({ head, takeStart, seek }: { head: number; takeStart: number; seek: (beat: number) => void }) {
  const { view, board, plan, selection, select } = useAeBoardEdit();
  const camera = useLayout((s) => s.aebCanvas);
  const viewport = useRef<HTMLDivElement>(null);
  const zones = currentZones().list;
  const fit = useCallback(() => {
    const el = viewport.current; if (!el) return;
    const width = Math.max(CARD, (zones.length - 1) * STEP + CARD), height = 940;
    const zoom = Math.min(1, Math.max(.2, Math.min((el.clientWidth - 48) / width, (el.clientHeight - 48) / height)));
    useLayout.getState().set({ aebCanvas: { zoom, x: (el.clientWidth - width * zoom) / 2, y: 24 } });
  }, [zones.length]);
  useEffect(() => { window.addEventListener('ae-board-fit', fit); return () => window.removeEventListener('ae-board-fit', fit); }, [fit]);
  useLayoutEffect(() => { if (view && camera.zoom === 1 && camera.x === 24 && camera.y === 24) fit(); }, [view?.song.mediaId]); // initial fit only
  const moveTo = (index: number) => { const el = viewport.current; if (!el) return;
    useLayout.getState().set({ aebCanvas: { ...camera, x: el.clientWidth / 2 - (index * STEP + CARD / 2) * camera.zoom } }); };
  const source = view && songSource(useStore.getState(), view.song);
  const media = useStore((s) => s.media.find((m) => m.id === view?.song.mediaId));
  const peaks = peaksOf(media), rate = peaksPerSecOf(media);
  const active = zones.findIndex((z) => source && head >= zoneBeat(z.t0, source.beats, view!.song.b) && head < zoneBeat(z.t1, source.beats, view!.song.b));
  return <div className="aeb-canvas-shell">
    <div className="aeb-song-strip ae-song-drop" aria-label={$t('音樂')} onClick={(e) => {
      if (!view || !source) return;
      const r = e.currentTarget.getBoundingClientRect();
      const t = view.song.a + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (view.song.b - view.song.a);
      const i = zones.findIndex((z) => t >= z.t0 && t < z.t1);
      moveTo(i < 0 ? zones.length - 1 : i);
      seek(zoneBeat(t, source.beats, view.song.b));
    }}>
      <div className="aeb-song-energy">{view?.music && Array.from({ length: 100 }, (_, i) => {
        const at = Math.floor(i / 100 * view.n);
        return <i key={i} style={{ height: `${Math.max(2, Math.min(100, (view.music?.energy[at] ?? 0) * 100))}%` }} />;
      })}</div>
      <div className="aeb-song-wave">{peaks && Array.from({ length: 100 }, (_, i) => { const t = view!.song.a + i / 100 * (view!.song.b - view!.song.a);
        return <i key={i} style={{ height: `${Math.max(5, Math.min(100, (peaks[Math.floor(t * rate)] ?? 0) * 100))}%` }} />; })}</div>
      <div className="aeb-song-sections">{zones.map((z, i) => {
        const beat = source ? zoneBeat(z.t0, source.beats, view!.song.b) : 0;
        const section = view?.music?.sections.find((s) => s.b0 <= beat && beat < s.b1);
        const energy = view?.music?.energy.slice(Math.floor(beat), Math.ceil(source ? zoneBeat(z.t1, source.beats, view!.song.b) : beat)) ?? [];
        const level = energy.length ? energy.reduce((a, b) => a + b, 0) / energy.length : .4;
        return <button key={z.id} className={i === active ? 'playing' : ''}
          style={{ flex: Math.max(.01, z.t1 - z.t0), backgroundColor: `hsl(${section?.kind === 'drop' ? 13 : section?.kind === 'intro' ? 210 : 265} 45% ${20 + level * 30}%)` }}
          >{String.fromCharCode(65 + i)} {clock(z.t0)}</button>;
      })}</div>
      {view && <div className="aeb-song-head" style={{ left: `${Math.max(0, Math.min(100, head / Math.max(1, view.n) * 100))}%` }} />}
    </div>
    <div ref={viewport} className="aeb-canvas-viewport ae-segs-drop" tabIndex={0} onPointerDown={(e) => { if (e.button !== 1) { if (!(e.target as HTMLElement).closest('input, textarea, select, button')) e.currentTarget.focus(); return; }
      const old = useLayout.getState().aebCanvas; dragPan(e.nativeEvent, (dx, dy) => useLayout.getState().set({ aebCanvas: { ...old, x: old.x + dx, y: old.y + dy } })); }}
      onWheel={(e) => { e.preventDefault(); const el = viewport.current; if (!el) return; const r = el.getBoundingClientRect(); const px = e.clientX - r.left, py = e.clientY - r.top;
        const z = Math.max(.15, Math.min(2.5, camera.zoom * Math.exp(-e.deltaY * .001))); const k = z / camera.zoom;
        useLayout.getState().set({ aebCanvas: { zoom: z, x: px - (px - camera.x) * k, y: py - (py - camera.y) * k } }); }}
      onDoubleClick={(e) => { if (e.target === e.currentTarget) fit(); }} onClick={(e) => { if (e.target === e.currentTarget) select(null); }}>
      <div className="aeb-canvas-content" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        {zones.map((z, i) => <React.Fragment key={z.id}>{i > 0 && <JointCard zone={z} index={i} />}
          <ZoneCard zone={z} index={i} active={i === active} head={head} takeStart={takeStart} seek={seek} /></React.Fragment>)}
      </div>
    </div>
  </div>;
}
