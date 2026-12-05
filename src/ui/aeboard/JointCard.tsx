import { $t } from '../../i18n';
import { useShallow } from 'zustand/react/shallow';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Dices, ImagePlus, Lock, Plus, Unlock, X } from 'lucide-react';

import { useStore, type Media } from '../../store';
import { captureVideoFrameImage } from '../../engine/media';

import { useAutoEdit, jointCutout, setJointCutout, poolsOfKind, resolvePool, type AeBlockPool, type AeJointCard } from '../../engine/autoEditSettings';
import { jointSubjectSlots } from '../../engine/subjectPop';
import { currentZones, songSource, takeItems, zoneBeat } from '../../engine/autoEditApply';
import { rerollJointCard } from '../../engine/aeBlocks';
import { useAeBoardEdit } from '../../engine/aeBoardEdit';

import { openMenu } from '../uiStore';

import { ensureMatte, matteAt, MATTE_SIZE, useMatte } from '../../engine/matte';
import { editedMatte, slotEdit, type CutoutFix } from '../../engine/cutoutEdit';
import { scoreMatte } from '../../engine/subjectPop';
import { matteDataId } from '../../engine/finalMatte';

import { AnimMediaPicker } from '../AnimMediaPicker';

import { ALL_ANIM_TEMPLATES } from '../PopPicker';

import { usePrefs } from '../../prefs';

import { openPicker } from '../Library';

import { useDrag } from '../uiStore';
import { speedOptionIds } from '../../engine/beatRemap';
import { openBlockPicker } from './blockPicker';
import { Piece } from './Piece';

import { CanvasBlock, CardHeader, BlockSlot, ResizeHandles, useFieldMins, kindIcon, pieceLabel, JOINT_TOP, CANVAS_SIZE_LIMITS, type BlockToken, type DropHint, type PieceDrag, type Point, type MoveBlock, type StartResize, type SelectedPiece } from './canvasShared';

export function JointChoiceField({ kind, poolSelect, slot, onPick, locked = false }: {
  kind: 'pop' | 'speed'; poolSelect?: React.ReactNode; slot: React.ReactNode;
  onPick: (e: React.MouseEvent<HTMLButtonElement>) => void; locked?: boolean;
}) {
  return <section className="aeb-canvas-field" data-ae-row={kind}>
    <header>{kindIcon(kind, 12)}<strong>{$t(kind === 'pop' ? '跳出動畫' : '進場變速')}</strong><span className="spacer" />
      <button title={$t('選擇')} disabled={locked} onClick={onPick}><Plus size={13} /></button></header>
    {poolSelect}{slot}
  </section>;
}

export function JointChoiceSlot({ kind, cardId, id, label, selected, dragging, drop, dataAttrs, onSelect,
  onPointerDown, onContextMenu, onRemove, removeDisabled }: {
  kind: 'pop' | 'speed'; cardId: string; id?: string; label: string; selected?: boolean; dragging?: boolean;
  drop?: 'over' | 'locked' | null; dataAttrs?: Record<string, string>;
  onSelect?: React.MouseEventHandler<HTMLDivElement>; onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>; onRemove?: () => void; removeDisabled?: boolean;
}) {
  return <BlockSlot kind={kind} empty={!id} emptyLabel="拖曳取代" drop={drop} dataAttrs={dataAttrs ?? { 'data-ae-zone': cardId, 'data-ae-joint': '1' }}>
    {id && <Piece kind={kind} value={id} label={label} className={`aeb-canvas-weight ${dragging ? 'dragging' : ''} ${selected ? 'selected' : ''}`}
      onClick={onSelect} onPointerDown={onPointerDown} onContextMenu={onContextMenu}
      onRemove={onRemove} removeDisabled={removeDisabled} />}
  </BlockSlot>;
}
export function JointPoolSelect({ pools, defaultId, value, disabled, onChange }: {
  pools: AeBlockPool[]; defaultId?: string; value?: string; disabled?: boolean;
  onChange: (id?: string) => void;
}) {
  if (pools.length <= 1) return null;
  const defId = defaultId && pools.some((p) => p.id === defaultId) ? defaultId : pools[0].id;
  return <label className="aeb-zone-pool-row"><span>{$t('集合')}</span>
    <select className="select aeb-zone-pool-select" disabled={disabled}
      value={value && pools.some((p) => p.id === value) ? value : 'custom'}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value === 'custom' ? undefined : e.target.value)}>
      {pools.map((p) => <option key={p.id} value={p.id}>{p.id === defId ? `${p.name} (${$t('預設')})` : p.name}</option>)}
      <option value="custom">{$t('自訂')}</option>
    </select>
  </label>;
}

const EMPTY_FIX: CutoutFix[] = [];
const jointFrames = new Map<string, HTMLCanvasElement>();
const jointPreviews = new Map<string, { canvas: HTMLCanvasElement; matte?: Uint8Array }>();
function remember<K, V>(cache: Map<K, V>, key: K, value: V, limit: number) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
}

const JointMaskPreview = React.memo(function JointMaskPreview({ media, time, fix }: { media: Media; time: number; fix?: CutoutFix[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [frameVer, setFrameVer] = useState(0);
  const t = media.kind === 'image' ? 0 : time;
  useMatte((s) => s.ver);
  const ai = matteAt(media, t);
  const frameKey = `${media.id}|${media.url}|${t}`;
  const previewKey = `${frameKey}|${media.width}x${media.height}|${ai ? `${ai.idx}:${matteDataId(ai.data)}` : 'none'}|${JSON.stringify(fix ?? EMPTY_FIX)}`;
  useEffect(() => {
    if (!ai) void ensureMatte(media, [t]);
  }, [media, t, !ai]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    if (jointFrames.has(frameKey)) return;
    const save = (source: CanvasImageSource, width: number, height: number) => {
      if (!alive || !width || !height) return;
      const scale = Math.min(1, 320 / Math.max(width, height));
      const snap = document.createElement('canvas');
      snap.width = Math.max(1, Math.round(width * scale));
      snap.height = Math.max(1, Math.round(height * scale));
      snap.getContext('2d')?.drawImage(source, 0, 0, snap.width, snap.height);
      remember(jointFrames, frameKey, snap, 32);
      setFrameVer((v) => v + 1);
    };
    if (media.kind === 'image') {
      const img = new Image();
      img.onload = () => save(img, img.naturalWidth, img.naturalHeight);
      img.src = media.url;
      return () => { alive = false; };
    }
    const video = document.createElement('video');
    const release = () => {
      video.pause();
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.removeAttribute('src');
      video.load();
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadedmetadata = () => {
      if (alive) video.currentTime = Math.max(0, Math.min(media.duration || t, t));
    };
    video.onseeked = () => {
      if (!alive || !video.videoWidth || !video.videoHeight) return;
      save(video, video.videoWidth, video.videoHeight);
      release();
    };
    video.src = media.url;
    return () => { alive = false; release(); };
  }, [frameKey, media.kind, media.duration, t]);
  useLayoutEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const cached = jointPreviews.get(previewKey);
    if (cached && cached.matte === ai?.data) {
      c.width = cached.canvas.width; c.height = cached.canvas.height;
      c.getContext('2d')?.drawImage(cached.canvas, 0, 0);
      return;
    }
    const frame = jointFrames.get(frameKey);
    if (!frame) { c.getContext('2d')?.clearRect(0, 0, c.width, c.height); return; }
    const w = frame.width, h = frame.height;
    const output = document.createElement('canvas');
    output.width = w; output.height = h;
    const g = output.getContext('2d');
    if (!g) return;
    g.drawImage(frame, 0, 0);
    if (ai) {
      const aspect = (media.width || w) / Math.max(1, media.height || h);
      const data = fix?.length
        ? editedMatte({ data: ai.data, size: MATTE_SIZE }, fix, aspect, `joint:${frameKey}:${ai.idx}:${matteDataId(ai.data)}`)
        : ai.data;
      const S = fix?.length ? Math.round(Math.sqrt(data.length)) : MATTE_SIZE;
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = S;
      maskCanvas.height = S;
      const imgData = maskCanvas.getContext('2d')!.createImageData(S, S);
      for (let i = 0; i < data.length; i++) {
        imgData.data[i * 4] = imgData.data[i * 4 + 1] = imgData.data[i * 4 + 2] = 255;
        imgData.data[i * 4 + 3] = data[i];
      }
      maskCanvas.getContext('2d')!.putImageData(imgData, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(maskCanvas, 0, 0, w, h);
      g.globalCompositeOperation = 'source-over';
      const box = scoreMatte(data, S).bbox;
      const bw = box[2] - box[0], bh = box[3] - box[1];
      if (bw > 0 && bh > 0) {
        const zoom = Math.min(4, 0.84 / Math.max(bw, bh));
        if (zoom > 1) {
          const centered = document.createElement('canvas');
          centered.width = w; centered.height = h;
          const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
          centered.getContext('2d')?.drawImage(output, (0.5 - cx * zoom) * w, (0.5 - cy * zoom) * h, zoom * w, zoom * h);
          output.getContext('2d')?.clearRect(0, 0, w, h);
          output.getContext('2d')?.drawImage(centered, 0, 0);
        }
      }
    }
    remember(jointPreviews, previewKey, { canvas: output, matte: ai?.data }, 64);
    c.width = w; c.height = h;
    c.getContext('2d')?.drawImage(output, 0, 0);
  }, [frameVer, previewKey, frameKey, ai, fix, media.width, media.height]);
  return <canvas ref={canvasRef} className="ae-lead-cutout" />;
});

export type EditingJointMask = { cardId: string; slotIdx: number; mediaId: string; time: number; fix: CutoutFix[]; commitOnClean?: boolean };

export function JointCard({ card, left, width, height, position, moveBlock, draggingNode, onHeight, startPieceDrag, pieceDrag, onResize, onStartLink, hoverPort, linkIssue, selectedPiece, onSelectPiece, onDuplicatePiece, onSavePiece, isMarqueeSelected, onFocusCanvas, onSelectNode, onEditMask, onChange, onCopy, onDelete, onSave }: {
  card: AeJointCard; left: number; width: number; height?: number; position: (id: string) => Point;
  moveBlock: MoveBlock; draggingNode: string | null; onHeight: (id: string, height: number) => void;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  pieceDrag: PieceDrag | null;
  onResize: StartResize;
  onStartLink?: (e: React.PointerEvent<HTMLElement>) => void;
  hoverPort?: boolean;
  linkIssue?: { status: 'ok' | 'warn' | 'error'; reason: string | null };
  selectedPiece?: SelectedPiece | null;
  onSelectPiece?: (piece: SelectedPiece) => void;
  onDuplicatePiece?: (token: BlockToken) => void;
  onSavePiece?: (token: BlockToken) => void;
  isMarqueeSelected?: boolean;
  onFocusCanvas?: () => void;
  onSelectNode?: (additive: boolean) => void;
  onEditMask: (req: EditingJointMask) => void;
  onChange: (next: AeJointCard) => void;
  onCopy: () => void;
  onDelete: () => void;
  onSave: (id: string) => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [maskTab, setMaskTab] = useState(0);
  const externalKind = useDrag((state) => {
    const target = state.drag?.target;
    if (target?.kind !== 'aeJoint' || (target.zoneId !== card.id && target.zoneId !== card.zoneId)) return null;
    return state.drag!.payload.kind === 'anim' ? 'pop' : 'speed';
  });
  const maskDropSlot = useDrag((state) => state.drag?.target?.kind === 'aeJointMask' && state.drag.target.cardId === card.id
    ? state.drag.target.slotIdx : -1);
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => onHeight(card.id, el.offsetHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [card.id, onHeight]);
  const { view, plan, prep, selection, select } = useAeBoardEdit(useShallow((s) => ({ view: s.view, plan: s.plan, prep: s.prep, selection: s.selection, select: s.select })));
  const storeMedia = useStore((s) => s.media);
  const takeId = useAutoEdit((s) => s.lastTake?.id);
  const selected = isMarqueeSelected || selection?.kind === 'joint' && selection.zoneId === card.id;
  const change = (next: AeJointCard) => { if (!card.locked) onChange(next); };
  const lock = () => onChange({ ...card, locked: card.locked ? undefined : true });
  const popId = Object.entries(card.pop).find(([, v]) => (v ?? 0) > 0)?.[0];
  const speedId = Object.entries(card.speed).find(([, v]) => (v ?? 0) > 0)?.[0];
  const maskSlots = jointSubjectSlots(card.pop, usePrefs.getState().animPresets);
  const source = view && songSource(useStore.getState(), view.song);
  const linkedZone = card.zoneId ? currentZones().list.find((z) => z.id === card.zoneId) : undefined;
  const linkedBeat = linkedZone && source && view ? zoneBeat(linkedZone.t0, source.beats, view.song.b) : null;
  const activePop = linkedBeat !== null && plan ? plan.pops.find((p) => Math.abs(p.b1 - linkedBeat) < 1e-3) : undefined;
  const takeAnimSlots = (() => {
    if (!takeId || !activePop || !source) return undefined;
    const anim = takeItems(null, takeId).anims.find((a) => Math.abs(a.start - source.time(activePop.b0)) < 1e-3);
    return anim?.slots.filter((sl) => sl.role === 'subject' && sl.cutout?.mode !== 'off');
  })();
  const maskAt = (slotIdx: number) => {
    const cutout = jointCutout(card, slotIdx);
    const plannedId = [activePop?.mediaId, ...(activePop?.extraMediaIds ?? [])][slotIdx];
    const footage = plannedId ? prep?.media.find((m) => m.id === plannedId) ?? view?.media.find((m) => m.id === plannedId) : undefined;
    const realId = footage && 'srcId' in footage && typeof footage.srcId === 'string' ? footage.srcId : plannedId?.split('@')[0];
    const takeSlot = takeAnimSlots?.[slotIdx];
    const media = storeMedia.find((m) => m.id === (cutout?.mediaId ?? realId ?? takeSlot?.mediaId));
    const time = media?.kind === 'video' ? cutout?.time ?? takeSlot?.sourceTime ?? (footage && 'from' in footage && typeof footage.from === 'number' ? footage.from : 0) : 0;
    return { cutout, media, time, fix: cutout ? cutout.fix ?? EMPTY_FIX : takeSlot ? slotEdit(takeSlot)?.fix ?? EMPTY_FIX : EMPTY_FIX };
  };
  const openAsImage = async (slotIdx: number, m: Media, t: number, fix: CutoutFix[], commitOnClean: boolean) => {
    if (m.kind === 'image') {
      onEditMask({ cardId: card.id, slotIdx, mediaId: m.id, time: 0, fix, commitOnClean });
      return;
    }
    const img = await captureVideoFrameImage(m, t);
    if (img) onEditMask({ cardId: card.id, slotIdx, mediaId: img.id, time: 0, fix, commitOnClean: true });
  };
  const pickMaskMedia = (slotIdx: number, anchor: HTMLElement) => {
    if (card.locked) return;
    openPicker(anchor, $t('選擇素材'), (close) => <AnimMediaPicker onPick={(id) => {
      close();
      const picked = useStore.getState().media.find((m) => m.id === id);
      if (picked) void openAsImage(slotIdx, picked, 0, [], true);
    }} />);
  };
  const openMaskEdit = (slotIdx: number, anchor: HTMLElement) => {
    if (card.locked) return;
    const { media, time, fix } = maskAt(slotIdx);
    if (media) void openAsImage(slotIdx, media, time, fix, false);
    else pickMaskMedia(slotIdx, anchor);
  };
  const hintFor = (kind: 'pop' | 'speed'): DropHint | null => card.locked ? null
    : pieceDrag?.drop && pieceDrag.drop.joint && pieceDrag.drop.zoneId === card.id && pieceDrag.drop.kind === kind ? pieceDrag.drop
      : externalKind === kind ? { zoneId: card.id, kind, index: 0, locked: false, joint: true } : null;
  const pickMenu = (kind: 'pop' | 'speed', e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (card.locked) return;
    openBlockPicker(kind, (id) => change(kind === 'pop' ? { ...card, pop: { [id]: 1 } } : { ...card, speed: { [id]: 1 } }),
      e.currentTarget, [], kind === 'pop' ? popId : speedId);
  };
  const singleSlot = (kind: 'pop' | 'speed', id: string | undefined, label: string) => {
    const hint = hintFor(kind);
    const isDragging = pieceDrag?.token.fromJoint === card.id && pieceDrag.token.kind === kind && pieceDrag.token.value === id;
    const isSel = selectedPiece?.jointId === card.id && selectedPiece.kind === kind && selectedPiece.value === id;
    return <JointChoiceSlot kind={kind} cardId={card.id} id={id} label={label} selected={isSel} dragging={isDragging}
      drop={hint ? hint.locked ? 'locked' : 'over' : null} removeDisabled={!!card.locked}
          onSelect={(e) => { e.stopPropagation(); if (id) onSelectPiece?.({ kind, value: id, label, jointId: card.id }); }}
          onPointerDown={(e) => { if (id) startPieceDrag({ kind, value: id, label, fromJoint: card.id }, e); }}
          onContextMenu={(e) => {
            e.preventDefault(); e.stopPropagation();
            if (!id) return;
            const token: BlockToken = { kind, value: id, label };
            onSelectPiece?.({ ...token, jointId: card.id });
            openMenu(e.clientX, e.clientY, [
              { label: $t('再製'), shortcut: 'Ctrl+D', action: () => onDuplicatePiece?.(token) },
              { label: $t('放進背包'), action: () => onSavePiece?.(token) },
              { separator: true },
              { label: $t('移除'), shortcut: 'Del', danger: true, disabled: !!card.locked, action: () => change(kind === 'pop' ? { ...card, pop: {} } : { ...card, speed: {} }) },
            ]);
          }} onRemove={() => {
            change(kind === 'pop' ? { ...card, pop: {} } : { ...card, speed: {} });
          }} />;
  };
  const st = useAutoEdit(useShallow((s) => ({ pools: s.pools, defaultPools: s.defaultPools })));
  const popPools = poolsOfKind(st, 'pop');
  const speedPools = poolsOfKind(st, 'speed');
  const rerollJoint = () => {
    const popPool = resolvePool(st, 'pop', card.popPoolId);
    const speedPool = resolvePool(st, 'speed', card.speedPoolId);
    const poolPops = popPool ? Object.keys(popPool.w).filter((k) => k !== '*' && popPool.w[k] > 0) : [];
    const poolSpeeds = speedPool ? Object.keys(speedPool.w).filter((k) => k !== '*' && speedPool.w[k] > 0) : [];
    const pops = poolPops.length ? poolPops : [...ALL_ANIM_TEMPLATES, ...usePrefs.getState().animPresets.map((p) => `my:${p.id}`)];
    const speeds = poolSpeeds.length ? poolSpeeds : speedOptionIds(useStore.getState().modules);
    change(rerollJointCard(card, pops, speeds));
  };
  const jointPoolSelect = (kind: 'pop' | 'speed', list: AeBlockPool[]) => {
    const key = kind === 'pop' ? 'popPoolId' : 'speedPoolId';
    return <JointPoolSelect pools={list} defaultId={st.defaultPools?.[kind]} value={card[key]} disabled={!!card.locked}
      onChange={(id) => change({ ...card, [key]: id })} />;
  };
  useFieldMins(cardRef, !!height);
  const shift = position(`joint:${card.id}`);
  const title = card.name || $t('段落進場');
  return <CanvasBlock cardRef={cardRef} className={`aeb-canvas-card aeb-canvas-joint ${height ? 'is-sized' : ''}`}
    dataAttrs={{ 'data-ae-joint-id': card.id, 'data-ae-row': 'joints', 'data-node': `joint:${card.id}` }}
    style={{ left: left + shift.x, top: JOINT_TOP + shift.y, width, minHeight: CANVAS_SIZE_LIMITS.joint.minH, ...(height ? { height } : {}) }}
    selected={selected} locked={card.locked} dragging={draggingNode === `joint:${card.id}`}
    onMove={(e) => moveBlock(`joint:${card.id}`, e)}
    onSelect={(additive) => onSelectNode ? onSelectNode(additive) : select({ kind: 'joint', zoneId: card.id })}
    onFocusCanvas={onFocusCanvas}
    onContextMenu={(e) => {
      openMenu(e.clientX, e.clientY, [
        { label: $t('重新命名'), action: () => setRenaming(true) },
        { label: $t('複製'), shortcut: 'Ctrl+C', action: onCopy },
        { label: $t('放進背包'), action: () => onSave(`joint:${card.id}`) },
        { separator: true },
        { label: $t('刪除'), shortcut: 'Del', danger: true, action: onDelete },
      ]);
    }}
    ports={onStartLink && <button type="button" className={`aeb-link-port bottom aeb-joint-port ${hoverPort ? 'active' : ''} ${linkIssue && linkIssue.status !== 'ok' ? `is-${linkIssue.status}` : ''}`} title={linkIssue?.reason ?? $t('拖曳連線到軌道以啟用')} onPointerDown={onStartLink} />}
    resize={<ResizeHandles onStart={(dir, e) => onResize(`joint:${card.id}`, dir, width, e)} />}>
    <CardHeader variant="joint" onMove={(e) => { moveBlock(`joint:${card.id}`, e); onFocusCanvas?.(); }} name={renaming ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={title}
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(false); }}
        onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(false); onChange({ ...card, name: v || undefined }); }} />
        : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenaming(true); }}>{title}</strong>}>
      <span className="spacer" />
      <button className={`aeb-lock-btn ${card.locked ? 'on' : ''}`} title={$t(card.locked ? '解鎖' : '鎖定')} onClick={(e) => { e.stopPropagation(); lock(); }}>{card.locked ? <Lock size={14} /> : <Unlock size={14} />}</button>
      <button title={$t('重骰')} disabled={card.locked} onClick={(e) => { e.stopPropagation(); rerollJoint(); }}><Dices size={14} /></button>
    </CardHeader>
    <div className="aeb-card-fields aeb-joint-body">
      <JointChoiceField kind="pop" locked={!!card.locked} onPick={(e) => pickMenu('pop', e)}
        poolSelect={jointPoolSelect('pop', popPools)} slot={singleSlot('pop', popId, popId ? pieceLabel('pop', popId) : '')} />
      <JointChoiceField kind="speed" locked={!!card.locked} onPick={(e) => pickMenu('speed', e)}
        poolSelect={jointPoolSelect('speed', speedPools)} slot={singleSlot('speed', speedId, speedId ? pieceLabel('speed', speedId) : '')} />
      {!!maskSlots.length && (() => {
        const activeIdx = Math.min(maskTab, maskSlots.length - 1);
        const { cutout, media, time, fix } = maskAt(activeIdx);
        return <section className="ae-lead-wrap ae-joint-masks" aria-label={$t('遮罩')}>
          <div className="ae-joint-masks-head"><ImagePlus size={13} /><strong>{$t('遮罩')}</strong><span className="spacer" /><span className="ae-joint-mask-count">{maskSlots.length}</span></div>
          {maskSlots.length > 1 && (
            <div className="ae-mask-tabs" role="tablist" onPointerDown={(e) => e.stopPropagation()}>
              {maskSlots.map((slot, idx) => (
                <button key={slot.key || idx} type="button" role="tab" aria-selected={idx === activeIdx}
                  className={`ae-mask-tab ${idx === activeIdx ? 'on' : ''}`}
                  onClick={(e) => { e.stopPropagation(); setMaskTab(idx); }}>
                  <span>{$t('遮罩')} {idx + 1}</span>
                </button>
              ))}
            </div>
          )}
          <div className={`ae-lead-card lib-thumb ${maskDropSlot === activeIdx ? 'drop-here' : ''}`} role="button" tabIndex={card.locked ? -1 : 0} aria-disabled={!!card.locked}
            data-ae-joint-mask={card.id} data-ae-mask-slot={activeIdx} data-ae-mask-locked={card.locked ? '1' : '0'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); openMaskEdit(activeIdx, e.currentTarget); }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (card.locked) return;
              const anchor = e.currentTarget;
              openMenu(e.clientX, e.clientY, [
                ...(media ? [{ label: $t('修正遮罩'), action: () => openMaskEdit(activeIdx, anchor) }] : []),
                { label: $t('選擇素材'), action: () => pickMaskMedia(activeIdx, anchor) },
                ...(cutout ? [{ separator: true as const }, { label: $t('清除'), danger: true, action: () => change(setJointCutout(card, activeIdx, null)) }] : []),
              ]);
            }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMaskEdit(activeIdx, e.currentTarget); } }}>
            {media ? <>
              <JointMaskPreview media={media} time={time} fix={fix} />
              {cutout && <button type="button" className="ec-icon ae-lead-clear" title={$t('清除')} disabled={!!card.locked}
                onClick={(e) => { e.stopPropagation(); change(setJointCutout(card, activeIdx, null)); }}><X size={15} /></button>}
            </> : <span><ImagePlus size={26} />{maskSlots.length > 1 ? `${$t('遮罩')} ${activeIdx + 1}` : $t('遮罩')}</span>}
          </div>
        </section>;
      })()}
    </div>
  </CanvasBlock>;
}

