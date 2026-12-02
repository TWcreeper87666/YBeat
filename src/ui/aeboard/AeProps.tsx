import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Crosshair, Dices, Play } from 'lucide-react';
import { $t, displayName } from '../../i18n';
import { uid, useStore } from '../../store';
import { usePrefs } from '../../prefs';
import { BUILTIN_COMBOS } from '../../modules/combos';
import { applySettings, applyZones, cutsLocked, editBoard, moveBoardCut, rowLocked, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { openSongRange } from '../AeSegments';
import { aeSong, songMedia, useAutoEdit, type AeZone } from '../../engine/autoEditSettings';
import { currentZones, editZones, overlayTrack, planHide, resetZones, songSource, zoneBeat } from '../../engine/autoEditApply';
import { applySong, fxTargets } from '../../engine/aeBoardEdit';
import { EffectInspector } from '../LeftPanel';
import { takeById } from '../../engine/takes';
import { AnimInspector } from '../AnimPanel';
import { AnimMediaPicker } from '../AnimMediaPicker';
import { openPicker } from '../Library';
import { FLAT_SHAPE } from '../../engine/energyShape';
import { mediaBeats } from '../../engine/beats';
import { pickBoardShot } from '../../engine/aeSwap';
import { POP_ORDER, animName } from '../PopPicker';
import { SPEED_NAMES, SPEED_VARIANTS, type SpeedVariant } from '../../engine/speedRamp';
import { CommitNumber } from '../DragNumber';
import { Seg, SegToggles, Switch } from '../Toggle';
import { beatSeconds } from './beatView';
import { overlaysForLane, pinBoardShot } from './trackLayout';
import { editTrBlock, rerollTrBlock, setTrBlockWeights, trBlocks, trBlockWeight } from './focus';
import { moduleGroups, previewModule, WeightList } from '../AutoEditPanel';
import { findGroup } from '../dockTree';
import { useDock } from '../Dock';
import { openShotFocus } from '../LeadDialog';
import { BlockInspector } from './BlockInspector';

useAeBoardEdit.subscribe((s, p) => {
  if (!s.selection || s.selection === p.selection) return;
  const g = findGroup(useDock.getState().layout, (t) => t.tabs.includes('inspector'));
  if (g && !g.tabs.includes('auto')) useDock.getState().activatePanel('inspector', true);
});

function LazyNumber(props: Omit<Parameters<typeof CommitNumber>[0], 'variant'>) {
  return <CommitNumber {...props} variant="text" />;
}

type Row = { label: string; node: React.ReactNode; id?: string };
function Section({ title, rows, extra }: { title: string; rows: Row[]; extra?: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return <>
    <div className="ec-row ec-section" onClick={() => setOpen(!open)}><div className="ec-left">
      <span className="twirl">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
      <span className="ec-sec-title">{title}</span></div></div>
    {open && rows.map((r) => <div key={r.label} className="ec-row" data-ae-focus={r.id === 'focus' || undefined}><div className="ec-left ec-plain">
      <span className="ec-label">{r.label}</span><div className="ec-node">{r.node}</div></div></div>)}
    {open && extra}
  </>;
}
const num = (value: number, onCommit: (v: number) => void, max = 100, suffix = '') =>
  <LazyNumber value={value} min={0} max={max} step={1} decimals={0} suffix={suffix} onCommit={onCommit} />;
const text = (value: unknown) => <span>{String(value ?? '—')}</span>;
const whens = [
  { id: 'beat', name: '每拍' }, { id: 'cut', name: '剪接點' },
  { id: 'accent', name: '重音' }, { id: 'drop', name: 'drop' }, { id: 'section', name: '整個段落' },
] as const;
export function AeInspector() {
  const { view, board, plan, selection, select } = useAeBoardEdit();
  const st = useAutoEdit();
  const media = useStore((s) => s.media);
  const modules = useStore((s) => s.modules);
  const combos = usePrefs((s) => s.fxCombos);
  // 編排還沒準備好、或選的東西已經不在了（例如重抽之後）：跟沒選東西一樣
  const empty = <div className="empty">{$t('在時間軸上選取片段、轉場或特效')}</div>;
  if (!view || !board || !plan || !selection) return empty;
  if (selection.kind === 'cell' || selection.kind === 'column' || selection.kind === 'joint') return <BlockInspector selection={selection} />;
  const beat = 'beats' in selection ? selection.beats[0] : undefined;
  const cut = selection.kind === 'cut' ? board.cuts.find((v) => v.b === beat) : undefined;
  const shot = selection.kind === 'shot' ? plan.shots.find((v) => v.b0 === beat) : undefined;
  const pin = shot && board.shots.find((v) => v.b0 === shot.b0);
  const pop = selection.kind === 'pop' ? plan.pops.find((v) => v.b0 === beat) : undefined;
  const speed = selection.kind === 'speed' ? plan.shots.find((v) => v.b0 === beat && v.speed) : undefined;
  const overlay = selection.kind === 'overlay' ? overlaysForLane(plan, selection.lane ?? -1).find((v) => v.b0 === beat) : undefined;
  const zone = selection.kind === 'zone' ? currentZones().list.find((v) => v.id === selection.id) : undefined;
  // 動畫方塊 = 那一版裡的一個動畫：屬性跟主時間軸選到動畫一樣（改了寫進那一塊，重排照樣保留）
  if (pop) {
    const src = songSource(useStore.getState(), view.song);
    const anim = src && takeById(st.lastTake?.id)?.anims.find((a) => Math.abs(a.start - src.time(pop.b0)) < 1e-3);
    if (anim) {
      const setPop = (patch: Partial<typeof pop>) => { if (!rowLocked(board, 'pops')) void editBoard({ ...board,
        pops: plan.pops.map((p) => p.b0 === pop.b0 ? { ...p, ...patch, edit: undefined } : p) }); };
      const rerollPop = () => {
        const pool = st.popVariants.filter((v) => v !== pop.variant && v !== 'textBehind' &&
          (!['crossShot', 'silhouetteWindow', 'subjectHole'].includes(v) || pop.revealMediaId));
        if (pool.length) setPop({ variant: pool[Math.floor(Math.random() * pool.length)] });
      };
      return <div className="ec plain aeb-inspector"><Section title={$t('動畫')} rows={[
        { label: $t('種類'), node: <select className="select" disabled={rowLocked(board, 'pops')} value={pop.variant}
          onChange={(e) => setPop({ variant: e.target.value as typeof pop.variant })}>{POP_ORDER.map((v) => <option key={v} value={v}>{animName(v)}</option>)}</select> },
        { label: $t('主體'), node: <button className="btn" disabled={rowLocked(board, 'pops')} onClick={(e) =>
          openPicker(e.currentTarget, $t('選擇素材'), (close) => <AnimMediaPicker onPick={(id) => {
            const subject = useAeBoardEdit.getState().prep?.extra.get(id)?.pop;
            setPop({ mediaId: id, ...(subject ? { cx: subject.cx, cy: subject.cy, path: subject.path } : {}) }); close();
          }} />)}>
          {media.find((m) => m.id === pop.mediaId)?.name ?? pop.mediaId}</button> },
        { label: $t('揭露'), node: <><button className="btn" disabled={rowLocked(board, 'pops')} onClick={(e) =>
          openPicker(e.currentTarget, $t('選擇素材'), (close) => <AnimMediaPicker onPick={(id) => { setPop({ revealMediaId: id }); close(); }} />)}>
          {media.find((m) => m.id === pop.revealMediaId)?.name ?? '—'}</button>
          {pop.revealMediaId && <button className="ec-icon" disabled={rowLocked(board, 'pops')} onClick={() => setPop({ revealMediaId: undefined })}>×</button>}</> },
        { label: $t('換一個'), node: <button className="btn" disabled={rowLocked(board, 'pops')} onClick={rerollPop}>{$t('換一個')}</button> },
        { label: $t('改回自動'), node: <button className="btn" disabled={rowLocked(board, 'pops') || !board.pops}
          onClick={() => void editBoard({ ...board, pops: undefined })}>{$t('改回自動')}</button> },
      ]} /><div style={rowLocked(board, 'pops') ? { pointerEvents: 'none', opacity: .65 } : undefined}>
        <AnimInspector key={anim.id} id={anim.id} /></div></div>;
    }
  }
  // 特效方塊 = 那一版裡的一個特效：屬性跟主時間軸選到特效一樣（改了寫進那一層的 edits）；分段自己的特效層不在這裡改
  if (overlay && selection.kind === 'overlay' && selection.lane !== undefined && selection.lane < st.rules.length) {
    const src = songSource(useStore.getState(), view.song);
    const track = overlayTrack(plan, selection.lane, planHide(st));
    const fx = src && track >= 0 ? takeById(st.lastTake?.id)?.effects.find((f) => f.trackId === takeById(st.lastTake?.id)?.tracks.fx[track]?.id && Math.abs(f.start - src.time(overlay.b0)) < 1e-3) : undefined;
    if (fx) {
      fxTargets.set(fx.id, { lane: selection.lane, b0: overlay.b0 });
      return <EffectInspector key={fx.id} id={fx.id} />;
    }
  }
  // 特效方塊 = 那一層產生的：屬性顯示那一層的設定
  const rule = selection.kind === 'track' ? st.rules.find((v) => v.id === selection.id)
    : overlay ? st.rules[selection.kind === 'overlay' ? selection.lane ?? -1 : -1] : undefined;
  const track = selection.kind === 'track' ? selection.id : undefined;
  const song = aeSong(useStore.getState(), st);
  const source = songSource(useStore.getState(), view.song);
  const fxOptions = [
    ...combos.map((c) => ({ id: c.id, name: c.name })),
    ...BUILTIN_COMBOS.map((c) => ({ id: c.id, name: displayName(c.name) })),
    ...modules.filter((m) => m.kind === 'effect').map((m) => ({ id: m.id, name: displayName(m.name) })),
  ];
  // 特效選單：組合 + 照分類分組
  const fxGroups = [
    { id: 'combos', label: $t('我的組合'), items: [...combos.map((c) => ({ id: c.id, label: c.name as React.ReactNode })),
      ...BUILTIN_COMBOS.map((c) => ({ id: c.id, label: displayName(c.name) as React.ReactNode }))] },
    ...moduleGroups('effect', modules.filter((m) => m.kind === 'effect')),
  ].filter((g) => g.items.length);
  const fxSelect = (value: string, onChange: (id: string) => void) => <select className="select" value={value}
    onChange={(e) => onChange(e.target.value)}>{fxGroups.map((g) => <optgroup key={g.id} label={g.label}>
      {g.items.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>)}</select>;
  const tryBtn = (id: string) => <button className="ec-icon" title={$t('預覽')} onClick={() => previewModule(id)}><Play size={12} /></button>;
  const change = (p: Parameters<typeof st.set>[0]) => applySettings(p, 'shape' in p ? 'fresh' : 'rules' in p ? 'fx' : undefined);
  const changeRule = (p: Partial<typeof st.rules[number]>) => {
    change({ rules: st.rules.map((r) => r.id === rule?.id ? { ...r, ...p } : r), recipe: 'custom',
      params: { ...st.params, id: 'custom' } });
  };
  const changeZone = (p: Partial<AeZone>) => {
    if (zone) void applyZones(() => editZones((list) => list.map((z) => z.id === zone.id ? { ...z, ...p } : z)));
  };
  const choose = (mediaId: string, start?: number) => {
    if (!shot || rowLocked(board, 'shots')) return;
    void editBoard(pinBoardShot(board, shot.b0, mediaId, start));
  };
  const reroll = () => {
    if (!shot || !source || rowLocked(board, 'shots')) return;
    const i = plan.shots.indexOf(shot);
    const seconds = beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0);
    const picked = pickBoardShot(plan.shots, i, view.media, seconds, st.direction);
    if (picked) choose(picked.mediaId, picked.in);
  };
  const rows: { title: string; rows: Row[]; extra?: React.ReactNode }[] = [];
  let kind = '', name = '';
  if (cut) {
    kind = $t('切點'); name = `${cut.b + 1}`;
    rows.push({ title: $t('編排'), rows: [
      { label: $t('模式'), node: <Seg value={cut.pin ? 'pin' : 'auto'} on={(v) => !cutsLocked(board) && void editBoard({ ...board,
        cuts: board.cuts.map((c) => selection.kind === 'cut' && selection.beats.includes(c.b)
          ? { b: c.b, ...(v === 'pin' ? { pin: true as const } : {}) } : c) })}
        opts={[{ v: 'auto', label: $t('自動') }, { v: 'pin', label: $t('指定') }]} /> },
      ...(selection.kind === 'cut' && selection.beats.length === 1 ? [{ label: $t('拍號'), node:
        <LazyNumber value={cut.b} min={.125} max={view.n - .125} step={.125} decimals={3} onCommit={(v) => {
          if (cutsLocked(board)) return;
          const next = moveBoardCut(board, cut.b, v); if (next) { void editBoard(next); select({ kind: 'cut', beats: [v] }); }
        }} /> }] : []),
    ] });
    if (selection.kind === 'cut' && selection.beats.length === 1) {
      const tr = board.tr?.find((t) => t.b === cut.b);
      const current = plan.shots.find((s) => s.b0 === cut.b)?.transition;
      const trMods = modules.filter((m) => m.kind === 'transition');
      const setTr = (moduleId: string | null, beats = tr?.beats ?? current?.beats ?? st.params.transitionBeats) =>
        void editBoard({ ...board, tr: [...(board.tr ?? []).filter((t) => t.b !== cut.b), { b: cut.b, moduleId, beats }] });
      rows.push({ title: $t('轉場'), rows: [
        { label: $t('種類'), node: <select className="select" disabled={rowLocked(board, 'tr')} value={tr?.moduleId ?? current?.moduleId ?? ''}
          onChange={(e) => setTr(e.target.value || null)}><option value="">{$t('硬切')}</option>
          {trMods.map((m) => <option key={m.id} value={m.id}>{displayName(m.name)}</option>)}</select> },
        { label: $t('長度'), node: <LazyNumber value={tr?.beats ?? current?.beats ?? st.params.transitionBeats} min={.25} max={4} step={.25} decimals={2}
          onCommit={(v) => { if (!rowLocked(board, 'tr')) setTr(tr?.moduleId ?? current?.moduleId ?? null, v); }} /> },
        { label: $t('換一個'), node: <button className="btn" disabled={rowLocked(board, 'tr') || !trMods.length} onClick={() => {
          const pool = trMods.filter((m) => m.id !== (tr?.moduleId ?? current?.moduleId));
          if (pool.length) setTr(pool[Math.floor(Math.random() * pool.length)].id);
        }}><Dices size={13} />{$t('換一個')}</button> },
        { label: $t('改回自動'), node: <button className="btn" disabled={rowLocked(board, 'tr') || !tr} onClick={() =>
          void editBoard({ ...board, tr: board.tr?.filter((t) => t.b !== cut.b) })}>{$t('改回自動')}</button> },
      ] });
    }
  }
  // 轉場區塊：這一段用哪些轉場（都不選 = 硬切）、每個切點用轉場的機率、長度
  const span = selection.kind === 'tr' ? trBlocks().find((t) => t.b0 === beat) : undefined;
  if (span) {
    // 改了自動的那塊 = 變成自己的
    const set = (patch: Partial<typeof span>) => editTrBlock(span, patch);
    const all = modules.filter((m) => m.kind === 'transition');
    kind = $t('轉場'); name = `${span.b0 + 1}–${span.b1}${span.auto ? ` · ${$t('自動')}` : ''}`;
    // 這一版在這塊裡用了哪些
    const used = plan.shots.filter((v) => v.b0 > 0 && v.b0 >= span.b0 && v.b0 < span.b1);
    const picked = [...new Set(used.flatMap((v) => v.transition ? [v.transition.moduleId] : []))];
    rows.push({ title: $t('編排'), rows: [
      { label: $t('頻率'), node: num(Math.round((span.rate ?? 1) * 100), (v) => set({ rate: v / 100 }), 100, '%') },
      { label: $t('長度'), node: <LazyNumber value={span.beats ?? st.params.transitionBeats} min={.25} max={4} step={.25} decimals={2}
        onCommit={(v) => set({ beats: v })} /> },
      { label: $t('這一版'), node: <span className="aeb-used">{picked.length ? picked.map((id) => <button key={id} type="button"
        className="link" onClick={() => previewModule(id)}>{displayName(modules.find((m) => m.id === id)?.name ?? id)}</button>)
        : $t('硬切')}</span> },
      { label: $t('重抽這一個'), node: <button className="btn" disabled={rowLocked(board, 'tr') || !span.ids.length} onClick={() => rerollTrBlock(span)}>
        <Dices size={13} />{$t('重抽')}</button> },
    ] });
    rows.push({ title: $t('轉場'), rows: [
      { label: `${span.ids.length}/${all.length}`, node: <><button className="link" onClick={() => setTrBlockWeights(span, all.map((m) => m.id), 1)}>{$t('全選')}</button>
        <button className="link" onClick={() => set({ ids: [], w: undefined })}>{$t('硬切')}</button></> },
    ], extra: <TrWeights groups={moduleGroups('transition', all)} weight={(id) => trBlockWeight(span, id)}
      setW={(ids, v) => setTrBlockWeights(span, ids, v)} /> });
  }
  if (shot) {
    kind = $t('鏡頭'); name = view.media.find((m) => m.id === shot.mediaId)?.name ?? shot.mediaId;
    const shotLocked = rowLocked(board, 'shots');
    const focus = pin?.focus;
    const openFocus = () => { if (!shotLocked) openShotFocus({ b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId, start: pin?.in ?? shot.in, focus }); };
    const clearFocus = () => { if (focus && !shotLocked) void editBoard({ ...board, shots: board.shots.map((s) => s.b0 === shot.b0 ? { b0: s.b0, mediaId: s.mediaId, in: s.in } : s) }); };
    rows.push({ title: $t('編排'), rows: [
      { label: $t('模式'), node: <div style={shotLocked ? { pointerEvents: 'none', opacity: .65 } : undefined}><Seg value={pin ? 'pin' : 'auto'} on={(v) => rowLocked(board, 'shots') ? undefined : v === 'auto'
        ? void editBoard({ ...board, shots: board.shots.filter((s) => s.b0 !== shot.b0) }) : choose(shot.mediaId)}
        opts={[{ v: 'auto', label: $t('自動') }, { v: 'pin', label: $t('指定') }]} /></div> },
      { label: $t('拍號'), node: text(`${shot.b0 + 1}–${shot.b1}`) },
      { label: $t('素材'), node: <select className="select" disabled={shotLocked} value={pin?.mediaId ?? shot.mediaId}
        onChange={(e) => choose(e.target.value)}>{view.media.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select> },
      ...(view.media.find((m) => m.id === (pin?.mediaId ?? shot.mediaId))?.kind === 'video' ? [{ label: $t('影片起點'),
        node: <div style={shotLocked ? { pointerEvents: 'none', opacity: .65 } : undefined}><LazyNumber value={pin?.in ?? shot.in} min={0} step={.1} decimals={2}
          onCommit={(v) => choose(pin?.mediaId ?? shot.mediaId, v)} /></div> }] : []),
      ...(view.media.find((m) => m.id === (pin?.mediaId ?? shot.mediaId))?.kind === 'video' ? [{ label: $t('變速位移'),
        node: <div style={shotLocked ? { pointerEvents: 'none', opacity: .65 } : undefined}><LazyNumber value={pin?.speedShift ?? 0} min={-10} max={10} step={.1} decimals={2} suffix="s"
          onCommit={(v) => { if (!shotLocked) void editBoard({ ...board, shots: [
            ...board.shots.filter((s) => s.b0 !== shot.b0),
            { b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId, in: pin?.in ?? shot.in, focus: pin?.focus, speedShift: v },
          ] }); }} /></div> }] : []),
      { label: $t('對焦'), id: 'focus', node: <><div style={shotLocked ? { pointerEvents: 'none', opacity: .65 } : undefined}><Seg value={focus ? 'pin' : 'auto'} on={(v) => v === 'pin' ? openFocus() : clearFocus()}
        opts={[{ v: 'auto', label: $t('自動') }, { v: 'pin', label: $t('指定') }]} /></div>
        {focus && <button className="ec-icon" title={$t('重新框選')} disabled={shotLocked} onClick={openFocus}><Crosshair size={13} /></button>}</> },
      { label: $t('重抽這一個'), node: <button className="btn" disabled={rowLocked(board, 'shots')} onClick={reroll}><Dices size={13} />{$t('換一個')}</button> },
    ] });
  }
  if (zone) {
    const fmt = (b: number) => String(Math.round(b * 100) / 100);
    kind = $t('分段'); name = `${fmt(zoneBeat(zone.t0, source?.beats ?? [], song?.b) + 1)}–${fmt(zoneBeat(zone.t1, source?.beats ?? [], song?.b))}`;
    rows.push({ title: $t('設定'), rows: [
      { label: $t('轉場'), node: <Seg value={zone.tr === undefined ? 'style' : zone.tr === null ? 'none' : 'only'}
        on={(v) => changeZone({ tr: v === 'style' ? undefined : v === 'none' ? null : Array.isArray(zone.tr) ? zone.tr : [] })}
        opts={[{ v: 'style', label: $t('照風格') }, { v: 'none', label: $t('不用') }, { v: 'only', label: $t('指定') }]} /> },
      { label: $t('轉場頻率'), node: num(Math.round((zone.trRate ?? st.params.transitionRate) * 100),
        (v) => changeZone({ trRate: v / 100 }), 100, '%') },
      { label: $t('風格特效量'), node: num(Math.round((zone.fxRate ?? 1) * 100),
        (v) => changeZone({ fxRate: v / 100 }), 200, '%') },
      { label: $t('特效層'), node: <button className="btn" onClick={() => changeZone({ rules: [
        ...(zone.rules ?? []), { id: uid(), moduleId: 'fx-flash', on: true, when: 'drop', levels: [0, 1, 2], chance: 1 },
      ] })}>{$t('新增')}</button> },
      ...(zone.rules ?? []).map((r, i) => ({ label: `${$t('特效層')} ${i + 1}`, node: <>
        <Switch v={r.on} on={(on) => changeZone({ rules: zone.rules?.map((v) => v.id === r.id ? { ...v, on } : v) })} />
        <select className="select" value={r.moduleId} onChange={(e) => changeZone({ rules: zone.rules?.map((v) =>
          v.id === r.id ? { ...v, moduleId: e.target.value } : v) })}>{fxOptions
            .map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select className="select" value={r.when} onChange={(e) => changeZone({ rules: zone.rules?.map((v) =>
          v.id === r.id ? { ...v, when: e.target.value as typeof r.when } : v) })}>
          {whens.map((w) => <option key={w.id} value={w.id}>{$t(w.name)}</option>)}
        </select>
        {num(Math.round(r.chance * 100), (v) => changeZone({ rules: zone.rules?.map((x) =>
          x.id === r.id ? { ...x, chance: v / 100 } : x) }), 100, '%')}
        <button className="ec-icon" onClick={() => changeZone({ rules: zone.rules?.filter((x) => x.id !== r.id) })}>×</button>
      </> })),
      { label: $t('固定鏡頭長度'), node: <Switch v={!!zone.beatsPerShot}
        on={(v) => changeZone({ beatsPerShot: v ? 2 : undefined })} /> },
      ...(zone.beatsPerShot ? [{ label: $t('鏡頭'), node: num(zone.beatsPerShot, (v) => changeZone({ beatsPerShot: v }), 32) }] : []),
      { label: $t('動畫'), node: <Switch v={!zone.noPop} on={(v) => changeZone({ noPop: v ? undefined : true })} /> },
      { label: $t('跟拍變速'), node: <Switch v={!zone.noSpeed} on={(v) => changeZone({ noSpeed: v ? undefined : true })} /> },
      { label: $t('給 AI 的指示'), node: <textarea className="text-input" defaultValue={zone.prompt ?? ''}
        onBlur={(e) => changeZone({ prompt: e.currentTarget.value.trim() || undefined })} /> },
    ] });
    if (Array.isArray(zone.tr)) {
      const all = modules.filter((m) => m.kind === 'transition');
      const setW = (ids: string[], v: number) => changeZone({ tr: v > 0
        ? [...new Set([...(Array.isArray(zone.tr) ? zone.tr : []), ...ids])] : (Array.isArray(zone.tr) ? zone.tr : []).filter((id) => !ids.includes(id)) });
      rows.push({ title: $t('指定轉場'), rows: [
        { label: `${zone.tr.length}/${all.length}`, node: <><button className="link" onClick={() => setW(all.map((m) => m.id), 1)}>{$t('全選')}</button>
          <button className="link" onClick={() => changeZone({ tr: [] })}>{$t('硬切')}</button></> },
      ], extra: <TrWeights groups={moduleGroups('transition', all)} weight={(id) => Array.isArray(zone.tr) && zone.tr.includes(id) ? 1 : 0}
        setW={setW} switchesOnly /> });
    }
  }
  if (pop || speed || overlay) {
    kind = pop ? $t('動畫') : speed ? $t('變速') : $t('特效層');
    name = pop?.variant ?? speed?.speed?.variant ?? overlay?.moduleId ?? '';
    const b0 = pop?.b0 ?? speed?.b0 ?? overlay?.b0 ?? 0, b1 = pop?.b1 ?? speed?.b1 ?? overlay?.b1 ?? 0;
    if (overlay) name = displayName(fxOptions.find((m) => m.id === overlay.moduleId)?.name ?? overlay.moduleId);
    rows.push({ title: $t('資訊'), rows: [
      { label: $t('種類'), node: overlay ? <>{text(name)}{tryBtn(overlay.moduleId)}</> : text(name) }, { label: $t('拍號'), node: text(`${b0 + 1}–${b1}`) },
      ...(overlay ? [] : [{ label: $t('素材'), node: text(pop ? media.find((m) => m.id === pop.mediaId)?.name ?? pop.mediaId
        : media.find((m) => m.id === speed?.mediaId)?.name ?? speed?.mediaId) }]),
      ...(pop?.revealMediaId ? [{ label: $t('揭露素材'), node:
        text(media.find((m) => m.id === pop.revealMediaId)?.name ?? pop.revealMediaId) }] : []),
    ] });
    if (speed?.speed) {
      const pin = board.speeds?.find((x) => x.b0 === speed.b0);
      const setSpeed = (variant: SpeedVariant | null, intensity = pin?.intensity ?? st.speedIntensity) => {
        if (rowLocked(board, 'speed')) return;
        void editBoard({ ...board, speeds: [...(board.speeds ?? []).filter((x) => x.b0 !== speed.b0), { b0: speed.b0, variant, intensity }] });
      };
      rows.unshift({ title: $t('變速'), rows: [
        { label: $t('種類'), node: <select className="select" disabled={rowLocked(board, 'speed')} value={pin?.variant ?? speed.speed.variant}
          onChange={(e) => setSpeed(e.target.value as SpeedVariant)}>
          {SPEED_VARIANTS.map((v) => <option key={v} value={v}>{$t(SPEED_NAMES[v])}</option>)}</select> },
        { label: $t('強度'), node: <LazyNumber value={Math.round((pin?.intensity ?? st.speedIntensity) * 100)} min={0} max={100} step={5} decimals={0} suffix="%"
          onCommit={(v) => setSpeed(pin?.variant ?? speed.speed!.variant, v / 100)} /> },
        { label: $t('換一個'), node: <button className="btn" disabled={rowLocked(board, 'speed')} onClick={() => {
          const pool = SPEED_VARIANTS.filter((v) => v !== (pin?.variant ?? speed.speed!.variant));
          if (pool.length) setSpeed(pool[Math.floor(Math.random() * pool.length)]);
        }}>{$t('換一個')}</button> },
        { label: $t('移除'), node: <button className="btn" disabled={rowLocked(board, 'speed')} onClick={() => setSpeed(null)}>{$t('移除')}</button> },
        { label: $t('改回自動'), node: <button className="btn" disabled={rowLocked(board, 'speed') || !pin} onClick={() =>
          void editBoard({ ...board, speeds: board.speeds?.filter((x) => x.b0 !== speed.b0) })}>{$t('改回自動')}</button> },
      ] });
    }
  }
  if (track === 'music') {
    kind = $t('音樂'); name = media.find((m) => m.id === song?.mediaId)?.name ?? '';
    const available = songMedia(useStore.getState());
    const bpm = media.find((m) => m.id === song?.mediaId);
    rows.push({ title: $t('設定'), rows: [
      { label: $t('音樂'), node: <select className="select" value={song?.mediaId ?? ''} onChange={(e) => {
        const m = available.find((x) => x.id === e.target.value); if (m) void applySong({ mediaId: m.id, a: 0, b: m.duration });
      }}>{available.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select> },
      { label: $t('範圍'), node: <>{song && `${song.a.toFixed(1)}–${song.b.toFixed(1)}s`}
        <button className="btn" onClick={() => openSongRange()}>{$t('選範圍')}</button></> },
      { label: 'BPM', node: text(bpm ? mediaBeats(bpm)?.bpm?.toFixed(1) : '—') },
      { label: $t('樂段'), node: text(view.music?.sections.length ?? 0) },
      { label: 'drop', node: text(view.music?.drops.length ?? 0) },
    ] });
  }
  if (track === 'energy') {
    kind = name = $t('能量');
    rows.push({ title: $t('設定'), rows: [
      { label: $t('整體強度'), node: <LazyNumber value={Math.round(st.shape.gain * 100)} min={-50} max={50}
        step={5} decimals={0} suffix="%" onCommit={(v) => change({ shape: { ...st.shape, gain: v / 100 } })} /> },
      { label: $t('對比'), node: <LazyNumber value={Math.round(st.shape.contrast * 100)} min={50} max={200}
        step={5} decimals={0} suffix="%" onCommit={(v) => change({ shape: { ...st.shape, contrast: v / 100 } })} /> },
      { label: $t('重設曲線'), node: <button className="btn" onClick={() => change({ shape: FLAT_SHAPE() })}>{$t('重設曲線')}</button> },
    ] });
  }
  if (track === 'pops') {
    kind = name = $t('動畫');
    rows.push({ title: $t('設定'), rows: [
      { label: $t('種類'), node: <SegToggles items={POP_ORDER.map((v) => ({ key: v, label: animName(v),
        v: st.popVariants.includes(v), on: (on) => change({ popVariants: on
          ? [...st.popVariants.filter((x) => x !== v), v] : st.popVariants.filter((x) => x !== v) }) }))} /> },
      { label: $t('次數'), node: num(st.popsPer32, (v) => change({ popsPer32: v }), 4) },
      { label: $t('文字'), node: <input className="text-input" value={st.popText}
        onChange={(e) => change({ popText: e.target.value })} /> },
    ] });
  }
  if (track === 'speed') {
    kind = name = $t('跟拍變速');
    rows.push({ title: $t('設定'), rows: [
      { label: $t('種類'), node: <SegToggles items={SPEED_VARIANTS.map((v) => ({ key: v, label: $t(SPEED_NAMES[v]),
        v: st.speedVariants.includes(v), on: (on) => change({ speedVariants: on
          ? [...st.speedVariants.filter((x) => x !== v), v] : st.speedVariants.filter((x) => x !== v) }) }))} /> },
      { label: $t('次數'), node: num(st.speedsPer32, (v) => change({ speedsPer32: v }), 8) },
      { label: $t('強度'), node: num(Math.round(st.speedIntensity * 100), (v) => change({ speedIntensity: v / 100 }), 100, '%') },
      { label: $t('整體加速'), node: <LazyNumber value={Math.round(st.speedBoost * 100)} min={100} max={300}
        step={10} decimals={0} suffix="%" onCommit={(v) => change({ speedBoost: v / 100 })} /> },
      { label: $t('每個鏡頭都套用'), node: <Switch v={st.speedEvery} on={(v) => change({ speedEvery: v })} /> },
    ] });
  }
  if (rule) {
    kind = $t('特效層'); name = displayName(fxOptions.find((m) => m.id === rule.moduleId)?.name ?? rule.moduleId);
    rows.push({ title: overlay ? $t('特效層') : $t('設定'), rows: [
      { label: $t('特效'), node: <>{fxSelect(rule.moduleId, (id) => changeRule({ moduleId: id }))}{tryBtn(rule.moduleId)}</> },
      { label: $t('時機'), node: <select className="select" value={rule.when} onChange={(e) =>
        changeRule({ when: e.target.value as typeof rule.when })}>{whens.map((w) =>
          <option key={w.id} value={w.id}>{$t(w.name)}</option>)}</select> },
      ...(rule.when === 'beat' ? [{ label: $t('每幾拍'), node: <select className="select" value={rule.every ?? 1}
        onChange={(e) => changeRule({ every: Number(e.target.value) as typeof rule.every })}>
        {[.5, 1, 2, 4].map((v) => <option key={v} value={v}>{v}</option>)}</select> }] : []),
      { label: $t('能量'), node: <SegToggles items={([0, 1, 2] as const).map((v) => ({ key: String(v), label: $t(['低能量', '中能量', '高能量'][v]),
        v: rule.levels.includes(v), on: (on) => changeRule({ levels: on ? [...rule.levels, v] : rule.levels.filter((x) => x !== v) }) }))} /> },
      { label: $t('機率'), node: num(Math.round(rule.chance * 100), (v) => changeRule({ chance: v / 100 }), 100, '%') },
    ] });
  }
  if (track && !rows.length) {
    const names: Record<string, string> = { zones: '分段', cuts: '切點', tr: '轉場', shots: '鏡頭' };
    kind = $t('軌道'); name = $t(names[track] ?? track);
    const count = track === 'zones' ? currentZones().list.length
      : track === 'cuts' ? board.cuts.length : track === 'shots' ? plan.shots.length
      : track === 'tr' ? plan.shots.filter((v) => v.transition).length : 0;
    rows.push({ title: $t('資訊'), rows: [
      { label: $t('數量'), node: text(count) },
      ...(track === 'zones' ? [{ label: $t('模式'), node: <button className="btn" onClick={() => void applyZones(resetZones)}>{$t('改回自動')}</button> }] : []),
      ...(track === 'cuts' || track === 'shots' || track === 'tr' ? [{ label: $t('重抽'), node: <button className="btn" disabled={track === 'cuts' ? cutsLocked(board) : rowLocked(board, track)}
        onClick={() => void editBoard(board, { [track]: true })}><Dices size={13} />{$t('重抽')}</button> }] : []),
    ] });
  }
  if (!kind) return empty;
  return <div className="ec plain aeb-inspector"><div className="ec-row ec-header"><div className="ec-left">
    <div className="ec-title"><span className="ae-role">{kind}</span><span className="ec-name">{name}</span></div>
  </div></div>{rows.map((section) => <Section key={section.title} {...section} />)}</div>;
}

/** 轉場區塊的權重清單（跟風格的轉場一樣照分類收合；點名稱試看） */
function TrWeights({ groups, weight, setW, switchesOnly = false }: { groups: ReturnType<typeof moduleGroups>; weight: (id: string) => number; setW: (ids: string[], v: number) => void; switchesOnly?: boolean }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return <WeightList groups={groups} weight={weight} setW={setW} open={open} toggle={toggle} onPick={previewModule} switchesOnly={switchesOnly} />;
}
