import { $t } from '../../i18n';
import React from 'react';

import { uid } from '../../store';
import { useAutoEdit, type AeBlockPool, type AeBoard, type AeJointCard, type AeMediaSet, type AeZone } from '../../engine/autoEditSettings';
import { beginHistoryTransaction, endHistoryTransaction } from '../../engine/history';
import { useAeBoardEdit, editZoneCells } from '../../engine/aeBoardEdit';
import { editZones } from '../../engine/autoEditApply';
import { blockLocked, deleteZone, filledZone, splitZone, zoneTemplate } from '../../engine/aeBlocks';
import { JOINT_TOP, type BlockToken, type LooseBlock, type Point, type SelectedPiece, type BlockKind } from './canvasShared';
import { withWildcardAuto } from './WeightRows';

export type BoardClipboard =
  | { kind: 'mediaSets'; items: AeMediaSet[] }
  | { kind: 'jointCards'; items: AeJointCard[] }
  | { kind: 'loose'; items: LooseBlock[] }
  | { kind: 'pools'; items: AeBlockPool[] }
  | { kind: 'zone'; zone: Pick<AeZone, 'cuts' | 'tr' | 'speed' | 'fx' | 'mediaSetId'> }
  | { kind: 'section'; row: ZoneSection; settings: Partial<Pick<AeZone, 'cuts' | 'tr' | 'speed' | 'fx' | 'mediaSetId'>> }
  | { kind: 'piece'; piece: BlockToken }
  | { kind: 'multi'; mediaSets?: AeMediaSet[]; pools?: AeBlockPool[]; jointCards?: AeJointCard[]; loose?: LooseBlock[]; points: Record<string, Point> };
export const boardClipboardRef: { current: BoardClipboard | null } = { current: null };
/** 從背包複製的內容（Ctrl+V 貼在滑鼠位置；其他來源照原本的位置貼） */
let backpackClip: BoardClipboard | null = null;
export function copyFromBackpack(clip: BoardClipboard) { boardClipboardRef.current = backpackClip = clip; }
export const clipboardFromBackpack = () => !!boardClipboardRef.current && boardClipboardRef.current === backpackClip;
export type ZoneSection = 'cuts' | 'shots' | 'tr' | 'speed' | 'fx';
export const isZoneSection = (row: string): row is ZoneSection => ['cuts', 'shots', 'tr', 'speed', 'fx'].includes(row);
export const copyZoneSection = (zone: AeZone, row: ZoneSection) => {
  const block = filledZone(zone, zoneTemplate(useAutoEdit.getState()));
  boardClipboardRef.current = { kind: 'section', row, settings: row === 'shots'
    ? { mediaSetId: zone.mediaSetId }
    : { [row]: structuredClone(block[row]) } };
};
export const pasteZoneSection = (zone: AeZone, clip: Extract<BoardClipboard, { kind: 'section' }>): AeZone =>
  ({ ...zone, ...structuredClone(clip.settings) });


export function createBoardClipboardActions({ zones, selectedNodesRef, selectedPiece, selectedLoose, loose, getJointCards, commitJointCards,
  positions, setPositions, mediaSets, mediaBox, poolBox, jointBox, scope, emptyMessage, setLoose, setSelectedNodes, setSelectedLoose,
  setSelectedPiece, select, insertBlock, duplicatePiece, copyPiece, removeMediaSet, removePool, selectNode, board }: {
  zones: AeZone[];
  selectedNodesRef: { current: string[] };
  selectedPiece: SelectedPiece | null; selectedLoose: string | null; loose: LooseBlock[];
  getJointCards: () => AeJointCard[];
  commitJointCards: (next: AeJointCard[], rerender?: boolean) => void;
  positions: Record<string, Point>;
  setPositions: (positions: Record<string, Point>) => void;
  mediaSets: { id: string; name: string }[];
  mediaBox: (id: string, idx: number) => { left: number; top: number };
  poolBox: (pool: AeBlockPool, idx: number) => { left: number; top: number };
  jointBox: (card: AeJointCard) => { left: number; top: number };
  scope: string; emptyMessage?: string | null;
  setLoose: (update: (list: LooseBlock[]) => LooseBlock[]) => void;
  setSelectedNodes: React.Dispatch<React.SetStateAction<string[]>>;
  setSelectedLoose: React.Dispatch<React.SetStateAction<string | null>>;
  setSelectedPiece: React.Dispatch<React.SetStateAction<SelectedPiece | null>>;
  select: ReturnType<typeof useAeBoardEdit.getState>['select'];
  insertBlock: (item: BlockToken, zoneId: string, insertIndex?: number, isJoint?: boolean, targetKind?: BlockKind, isPool?: boolean) => void;
  duplicatePiece: (token: BlockToken, x?: number, y?: number) => void;
  copyPiece: (token: BlockToken) => void;
  removeMediaSet: (id: string) => void; removePool: (id: string) => void;
  selectNode: (nodeId: string | null, additive?: boolean) => void;
  board: AeBoard | null | undefined;
}) {
  const copySelected = (overrideSetId?: string, overrideJointId?: string, forcedNodes?: string[]) => {
    const st = useAutoEdit.getState();
    const sel = useAeBoardEdit.getState().selection;
    const curSel = forcedNodes ?? selectedNodesRef.current;
    if (!forcedNodes && !overrideSetId && !overrideJointId && sel?.kind === 'cell' && isZoneSection(sel.row)) {
      const zone = zones.find((z) => z.id === sel.zoneId);
      if (zone) copyZoneSection(zone, sel.row);
      return;
    }
    if (!forcedNodes && !overrideSetId && !overrideJointId && selectedPiece) {
      copyPiece(selectedPiece);
      return;
    }
    const setIds = overrideSetId ? [overrideSetId] : overrideJointId ? [] : curSel.filter((k) => k.startsWith('footage:')).map((k) => k.slice(8));
    const jointIds = overrideJointId ? [overrideJointId] : overrideSetId ? [] : curSel.filter((k) => k.startsWith('joint:')).map((k) => k.slice(6));
    const poolIds = overrideSetId || overrideJointId ? [] : curSel.filter((k) => k.startsWith('pool:')).map((k) => k.slice(5));
    if (!forcedNodes && !overrideSetId && !overrideJointId && !jointIds.length && sel?.kind === 'joint' && curSel.length === 0) jointIds.push(sel.zoneId);
    const looseIds = overrideSetId || overrideJointId ? [] : curSel.filter((k) => k.startsWith('loose:')).map((k) => k.slice(6));
    if (!forcedNodes && !looseIds.length && selectedLoose && !overrideSetId && !overrideJointId) looseIds.push(selectedLoose);
    const sets: AeMediaSet[] = setIds.map((id) => id === 'default'
      ? { id: 'default', name: st.defaultMediaSetName || $t('素材'), pick: st.pick, segs: structuredClone(st.segs), order: st.order, analyze: st.analyze, lead: st.lead ? structuredClone(st.lead) : null }
      : structuredClone(st.mediaSets?.find((s) => s.id === id))).filter((x): x is AeMediaSet => !!x);
    const copiedJoints = getJointCards().filter((c) => jointIds.includes(c.id)).map((c) => structuredClone(c));
    const copiedPools = (st.pools ?? []).filter((p) => poolIds.includes(p.id)).map((p) => structuredClone(p));
    const copiedLoose = loose.filter((b) => looseIds.includes(b.id)).map((b) => ({ ...b }));
    const count = sets.length + copiedPools.length + copiedJoints.length + copiedLoose.length;
    if (count > 1) {
      const points: Record<string, Point> = {};
      sets.forEach((ms) => { const box = mediaBox(ms.id, Math.max(0, mediaSets.findIndex((s) => s.id === ms.id))); points[`footage:${ms.id}`] = { x: box.left, y: box.top }; });
      copiedPools.forEach((pool) => { const box = poolBox(pool, Math.max(0, (st.pools ?? []).findIndex((p) => p.id === pool.id))); points[`pool:${pool.id}`] = { x: box.left, y: box.top }; });
      copiedJoints.forEach((card) => { const box = jointBox(card); points[`joint:${card.id}`] = { x: box.left, y: box.top }; });
      copiedLoose.forEach((b) => { points[`loose:${b.id}`] = { x: b.x, y: b.y }; });
      boardClipboardRef.current = { kind: 'multi', mediaSets: sets, pools: copiedPools, jointCards: copiedJoints, loose: copiedLoose, points };
      return;
    }
    if (sets.length) { boardClipboardRef.current = { kind: 'mediaSets', items: sets }; return; }
    if (copiedPools.length) { boardClipboardRef.current = { kind: 'pools', items: copiedPools }; return; }
    if (copiedJoints.length) { boardClipboardRef.current = { kind: 'jointCards', items: copiedJoints }; return; }
    if (copiedLoose.length) { boardClipboardRef.current = { kind: 'loose', items: copiedLoose }; return; }
    const zoneId = !overrideSetId && !overrideJointId ? (curSel.find((k) => k.startsWith('zone:'))?.slice(5) ?? (!forcedNodes && sel?.kind === 'column' ? sel.zoneId : undefined)) : undefined;
    if (zoneId) {
      const z = zones.find((x) => x.id === zoneId);
      if (z) {
        const b = filledZone(z, zoneTemplate(st));
        boardClipboardRef.current = { kind: 'zone', zone: { cuts: structuredClone(b.cuts), tr: structuredClone(b.tr), speed: structuredClone(b.speed), fx: structuredClone(b.fx), ...(z.mediaSetId ? { mediaSetId: z.mediaSetId } : {}) } };
      }
    }
  };
  const pasteBoard = (atX?: number, atY?: number, payload?: BoardClipboard) => {
    const clip = payload ?? boardClipboardRef.current;
    if (!clip) return;
    const st = useAutoEdit.getState();
    const sel = useAeBoardEdit.getState().selection;
    const curSel = selectedNodesRef.current;
    if (clip.kind === 'section') {
      if (sel?.kind === 'cell' && sel.row === clip.row) {
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === sel.zoneId && !blockLocked(z, clip.row, board?.locks)
          ? pasteZoneSection(z, clip) : z)), clip.row);
      }
      return;
    }
    if (clip.kind === 'piece') {
      const zTarget = atX === undefined ? (sel?.kind === 'column' ? sel.zoneId : curSel.find((k) => k.startsWith('zone:'))?.slice(5)) : undefined;
      const jTarget = atX === undefined ? (sel?.kind === 'joint' ? sel.zoneId : curSel.find((k) => k.startsWith('joint:'))?.slice(6)) : undefined;
      if (jTarget && (clip.piece.kind === 'pop' || clip.piece.kind === 'speed')) {
        insertBlock({ ...clip.piece, fromZone: undefined, fromJoint: undefined, detachedId: undefined }, jTarget, undefined, true);
        return;
      }
      if (zTarget && clip.piece.kind !== 'pop') {
        insertBlock({ ...clip.piece, fromZone: undefined, fromJoint: undefined, detachedId: undefined }, zTarget);
        return;
      }
      duplicatePiece(clip.piece, atX, atY);
      return;
    }
    if (clip.kind === 'zone') {
      const targetZoneIds = [...new Set([
        ...curSel.filter((k) => k.startsWith('zone:')).map((k) => k.slice(5)),
        ...(sel?.kind === 'column' ? [sel.zoneId] : []),
      ])];
      if (targetZoneIds.length) {
        void editZoneCells(() => editZones((list) => list.map((z) => targetZoneIds.includes(z.id) ? { ...z, ...structuredClone(clip.zone) } : z)), 'all');
      }
      return;
    }
    const setsToPaste = clip.kind === 'mediaSets' ? clip.items : clip.kind === 'multi' ? clip.mediaSets ?? [] : [];
    const poolsToPaste = clip.kind === 'pools' ? clip.items : clip.kind === 'multi' ? clip.pools ?? [] : [];
    const jointsToPaste = clip.kind === 'jointCards' ? clip.items : clip.kind === 'multi' ? clip.jointCards ?? [] : [];
    const looseToPaste = clip.kind === 'loose' ? clip.items : clip.kind === 'multi' ? clip.loose ?? [] : [];
    const pointFor = (key: string, fallback: { left: number; top: number }) => clip.kind === 'multi' && clip.points[key]
      ? { left: clip.points[key].x, top: clip.points[key].y } : fallback;
    const sourcePoints = [
      ...setsToPaste.map((ms) => pointFor(`footage:${ms.id}`, mediaBox(ms.id, Math.max(0, mediaSets.findIndex((s) => s.id === ms.id))))),
      ...poolsToPaste.map((pool) => pointFor(`pool:${pool.id}`, poolBox(pool, Math.max(0, (st.pools ?? []).findIndex((p) => p.id === pool.id))))),
      ...jointsToPaste.map((card) => pointFor(`joint:${card.id}`, jointBox(card))),
      ...looseToPaste.map((b) => pointFor(`loose:${b.id}`, { left: b.x || 120, top: b.y || 120 })),
    ];
    const minX = Math.min(...sourcePoints.map((p) => p.left));
    const minY = Math.min(...sourcePoints.map((p) => p.top));
    const anchorX = sourcePoints.length > 1 ? (minX + Math.max(...sourcePoints.map((p) => p.left))) / 2 : minX;
    const anchorY = sourcePoints.length > 1 ? (minY + Math.max(...sourcePoints.map((p) => p.top))) / 2 : minY;
    const target = (x: number, y: number) => ({ x: x + (atX === undefined ? 36 : atX - anchorX), y: y + (atY === undefined ? 36 : atY - anchorY) });
    const nextSel: string[] = [];
    const nextPos = { ...positions };
    let posChanged = false;
    beginHistoryTransaction();
    try {
    if (setsToPaste.length) {
      const cur = st.mediaSets ?? [];
      const added: AeMediaSet[] = [];
      setsToPaste.forEach((ms, i) => {
        const id = uid();
        added.push({ ...structuredClone(ms), id, name: `${ms.name} ${$t('複製')}`, segs: ms.segs.map((g) => ({ ...g, id: uid() })) });
        const srcIdx = ms.id === 'default' ? 0 : mediaSets.findIndex((s) => s.id === ms.id);
        const srcBox = pointFor(`footage:${ms.id}`, mediaBox(ms.id, Math.max(0, srcIdx)));
        const targetIdx = mediaSets.length + i;
        const baseTop = 400 + targetIdx * 440;
        const { x: targetLeft, y: targetTop } = target(srcBox.left, srcBox.top);
        nextPos[`${scope}:footage:${id}`] = { x: targetLeft - (emptyMessage ? 0 : -380), y: targetTop - baseTop };
        posChanged = true;
        nextSel.push(`footage:${id}`);
      });
      useAutoEdit.getState().set({ mediaSets: [...cur, ...added] });
    }
    if (poolsToPaste.length) {
      const cur = useAutoEdit.getState().pools ?? [];
      const added = poolsToPaste.map((pool, pasteIdx) => {
        const id = uid();
        const idx = (st.pools ?? []).findIndex((p) => p.id === pool.id);
        const src = pointFor(`pool:${pool.id}`, poolBox(pool, Math.max(0, idx)));
        const point = target(src.left, src.top);
        nextPos[`${scope}:pool:${id}`] = { x: point.x - (emptyMessage ? 0 : -380), y: point.y - (cur.length + pasteIdx) * 220 };
        nextSel.push(`pool:${id}`);
        posChanged = true;
        return { ...structuredClone(pool), id, name: `${pool.name} ${$t('複製')}` };
      });
      useAutoEdit.getState().set({ pools: [...cur, ...added] });
    }
    if (jointsToPaste.length) {
      const cur = getJointCards();
      const added: AeJointCard[] = [];
      jointsToPaste.forEach((c) => {
        const id = uid();
        const baseName = c.name || $t('段落進場');
        const copy: AeJointCard = {
          ...structuredClone(c),
          id,
          zoneId: undefined,
          name: `${baseName} ${$t('複製')}`,
        };
        const srcBox = pointFor(`joint:${c.id}`, jointBox(c));
        const point = target(srcBox.left, srcBox.top);
        const targetLeft = point.x, targetTop = point.y;
        nextPos[`${scope}:joint:${id}`] = { x: targetLeft, y: targetTop - JOINT_TOP };
        posChanged = true;
        added.push(copy);
        nextSel.push(`joint:${id}`);
      });
      commitJointCards([...cur, ...added], false);
    }
    if (posChanged) {
      setPositions(nextPos);
    }
    if (looseToPaste.length) {
      const added = looseToPaste.map((b) => {
        const id = uid();
        nextSel.push(`loose:${id}`);
        const src = pointFor(`loose:${b.id}`, { left: b.x || 120, top: b.y || 120 });
        const point = target(src.left, src.top);
        const { detachedId: _detachedId, fromZone: _fromZone, fromPool: _fromPool, fromJoint: _fromJoint, ...copy } = b;
        return { ...copy, id, x: point.x, y: point.y };
      });
      setLoose((list) => [...list, ...added]);
    }
    if (nextSel.length) {
      selectedNodesRef.current = nextSel;
      setSelectedNodes(nextSel);
      if (nextSel.length === 1 && nextSel[0].startsWith('joint:')) select({ kind: 'joint', zoneId: nextSel[0].slice(6) });
      else select(null);
    }
    } finally { endHistoryTransaction(true); }
  };
  const duplicateSelected = (overrideSetId?: string, overrideJointId?: string) => {
    const sel = useAeBoardEdit.getState().selection;
    if (!overrideSetId && !overrideJointId && selectedPiece) {
      duplicatePiece(selectedPiece);
      return;
    }
    if (!overrideSetId && !overrideJointId && selectedNodesRef.current.length <= 1 && sel?.kind === 'column') {
      const z = zones.find((x) => x.id === sel.zoneId);
      if (z && z.t1 - z.t0 > 0.25) {
        const mid = (z.t0 + z.t1) / 2, id = uid();
        const b = filledZone(z, zoneTemplate(useAutoEdit.getState()));
        void editZoneCells(() => editZones((list) => splitZone(list, z.id, mid, id).map((item) => item.id === id ? { ...item, cuts: structuredClone(b.cuts), tr: structuredClone(b.tr), speed: structuredClone(b.speed), fx: structuredClone(b.fx), ...(z.mediaSetId ? { mediaSetId: z.mediaSetId } : {}) } : item)), 'all');
        return;
      }
    }
    copySelected(overrideSetId, overrideJointId);
    pasteBoard();
  };
  const deleteSelectedBoard = () => {
    if (selectedPiece) {
      if (selectedPiece.zoneId) {
        const z = zones.find((item) => item.id === selectedPiece.zoneId);
        const k = selectedPiece.kind;
        if (z && k !== 'pop' && !blockLocked(z, k, board?.locks)) {
          const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
          if (k === 'fx') {
            void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? { ...item, fx: block.fx.filter((r) => r.moduleId !== selectedPiece.value) } : item)), 'fx');
          } else {
            const w = { ...block[k].w };
            delete w[selectedPiece.value as keyof typeof w];
            void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? { ...item, [k]: { ...block[k], w: withWildcardAuto(w, k === 'tr') } } : item)), k);
          }
        }
      } else if (selectedPiece.jointId) {
        const curList = getJointCards();
        const j = curList.find((c) => c.id === selectedPiece.jointId);
        if (j && !j.locked) {
          commitJointCards(curList.map((c) => c.id === j.id ? (selectedPiece.kind === 'pop' ? { ...c, pop: {} } : { ...c, speed: {} }) : c), !!j.zoneId);
        }
      }
      setSelectedPiece(null);
      return true;
    }
    return deleteNodes(selectedNodesRef.current, selectedLoose);
  };
  /** 刪掉畫布上的卡片 / 散落方塊（node id：zone: / joint: / pool: / footage: / loose:），一步復原 */
  const deleteNodes = (curSel: string[], extraLoose?: string | null) => {
    const looseIds = new Set(curSel.filter((k) => k.startsWith('loose:')).map((k) => k.slice(6)));
    if (extraLoose) looseIds.add(extraLoose);
    const setIds = curSel.filter((k) => k.startsWith('footage:') && k !== 'footage:default').map((k) => k.slice(8));
    const poolIds = curSel.filter((k) => k.startsWith('pool:')).map((k) => k.slice(5));
    const jointIds = curSel.filter((k) => k.startsWith('joint:')).map((k) => k.slice(6));
    const zoneIds = curSel.filter((k) => k.startsWith('zone:')).map((k) => k.slice(5)).filter((id) => zones.findIndex((z) => z.id === id) > 0);
    if (looseIds.size || setIds.length || poolIds.length || jointIds.length || zoneIds.length) {
      beginHistoryTransaction();
      try {
      if (looseIds.size) { setLoose((list) => list.filter((b) => !looseIds.has(b.id))); setSelectedLoose(null); }
      for (const id of setIds) removeMediaSet(id);
      for (const id of poolIds) removePool(id);
      if (jointIds.length) {
        const curList = getJointCards();
        const rerender = curList.some((c) => jointIds.includes(c.id) && !!c.zoneId);
        commitJointCards(curList.filter((c) => !jointIds.includes(c.id)), rerender);
      }
      for (const id of zoneIds) {
        const z = zones.find((x) => x.id === id);
        if (z && !blockLocked(z, 'cuts', board?.locks) && !z.locks?.includes('all')) void editZoneCells(() => editZones((list) => deleteZone(list, id)), 'cuts');
      }
      selectNode(null);
      } finally { endHistoryTransaction(true); }
      return true;
    }
    return false;
  };
  return { copySelected, pasteBoard, duplicateSelected, deleteSelectedBoard, deleteNodes };
}
