import { $t } from '../../i18n';
import { displayName } from '../../i18n';
import { useStore, uid } from '../../store';
import { useAutoEdit, type AeBoard, type AeJointCard, type AeZone } from '../../engine/autoEditSettings';
import { aeSong, editZones } from '../../engine/autoEditApply';
import { blockLocked, filledZone, zoneTemplate } from '../../engine/aeBlocks';
import { editZoneCells } from '../../engine/aeBoardEdit';
import { SPEED_NAMES, type SpeedVariant } from '../../engine/speedRamp';
import { animDisplayName, isAutoAnim } from '../PopPicker';
import { beatVariantOf } from '../../engine/beatRemap';
import type { DragPayload } from '../uiStore';

import type { BlockKind, BlockToken, LooseBlock } from './canvasShared';
import { insertIntoJoint, insertIntoPool, insertIntoZone, removeFromSource, sourceLocked } from './pieceOps';

export function createPieceOperations({ zones, board, getJointCards, updatePoolWeights, setLoose, setSelectedLoose,
  jointBox, addBlock, poolDropRef }: {
  zones: AeZone[]; board: AeBoard | null | undefined;
  getJointCards: () => AeJointCard[];
  updatePoolWeights: (id: string, w: Record<string, number>) => void;
  setLoose: (update: (list: LooseBlock[]) => LooseBlock[]) => void;
  setSelectedLoose: (id: string | null) => void;
  jointBox: (card: AeJointCard) => { left: number; top: number; width: number };
  addBlock: (kind: BlockKind, value: string, label: string, x: number, y: number) => void;
  poolDropRef: { current: (event: Event) => void };
}) {
  const removeZones = (item: BlockToken, list: AeZone[]) =>
    removeFromSource(item, list, [], [], zoneTemplate(useAutoEdit.getState())).zones;
  const removeJoints = (item: BlockToken, list: AeJointCard[]) =>
    removeFromSource(item, [], list, [], zoneTemplate(useAutoEdit.getState())).jointCards;
  const removePools = (item: BlockToken, pools: NonNullable<ReturnType<typeof useAutoEdit.getState>['pools']>) =>
    removeFromSource(item, [], [], pools, zoneTemplate(useAutoEdit.getState())).pools;
  const insertBlock = (item: BlockToken, zoneId: string, insertIndex?: number, isJoint?: boolean, targetKind?: BlockKind, isPool?: boolean) => {
    if (item.value === '*') item = { ...item, percent: undefined, weight: undefined, fx: undefined };
    const row = targetKind ?? item.kind;
    if (isPool) {
      if (row !== 'tr' && row !== 'speed' && row !== 'pop') return;
      if (item.value === '*') return;
      const st = useAutoEdit.getState();
      const targetPool = (st.pools ?? []).find((p) => p.id === zoneId && p.kind === row);
      if (!targetPool) return;
      if (sourceLocked(item, zones, getJointCards(), board?.locks)) return;
      if (item.fromPool === zoneId && item.kind === row) {
        const entries = Object.entries(targetPool.w);
        const oldIdx = entries.findIndex(([k]) => k === item.value);
        if (oldIdx === -1) return;
        const [moved] = entries.splice(oldIdx, 1);
        const toIdx = insertIndex === undefined ? entries.length : Math.max(0, Math.min(entries.length, oldIdx < insertIndex ? insertIndex - 1 : insertIndex));
        if (toIdx === oldIdx) return;
        entries.splice(toIdx, 0, moved);
        updatePoolWeights(zoneId, Object.fromEntries(entries));
        return;
      }
      void editZoneCells(() => {
        if (item.fromZone) editZones((list) => removeZones(item, list));
        if (item.fromJoint && (item.kind === 'pop' || item.kind === 'speed')) {
          const curSong = aeSong(useStore.getState(), useAutoEdit.getState());
          const cards = getJointCards();
          if (curSong) useAutoEdit.getState().set({
            song: { ...curSong, jointCards: removeJoints(item, cards) },
          });
        }
        const curPools = useAutoEdit.getState().pools ?? [];
        const nextPools = insertIntoPool(removePools(item, curPools), item, zoneId, insertIndex);
        useAutoEdit.getState().set({ pools: nextPools });
        if (item.detachedId) setLoose((list) => list.filter((b) => b.id !== item.detachedId));
      }, row);
      setSelectedLoose(null);
      return;
    }
    if (isJoint) {
      if (row !== 'pop' && row !== 'speed') return;
      const list = getJointCards();
      const targetCard = list.find((c) => c.id === zoneId);
      if (!targetCard || targetCard.locked) return;
      const linkedZone = targetCard.zoneId ? zones.find((z) => z.id === targetCard.zoneId) : undefined;
      if (linkedZone && blockLocked(linkedZone, 'joints', board?.locks)) return;
      if (item.fromJoint === zoneId) return;
      if (sourceLocked(item, zones, list, board?.locks)) return;
      const applyJoint = () => {
        if (item.fromZone && row === 'speed') {
          editZones((zs) => removeZones(item, zs));
        }
        const curList = getJointCards();
        const curTarget = curList.find((c) => c.id === zoneId) ?? targetCard;
        const oldId = row === 'pop'
          ? Object.entries(curTarget.pop).find(([, v]) => (v ?? 0) > 0)?.[0]
          : Object.entries(curTarget.speed).find(([, v]) => (v ?? 0) > 0)?.[0];
        if (oldId && oldId !== item.value) {
          const oldLabel = row === 'pop' ? animDisplayName(oldId)
            : SPEED_NAMES[oldId as SpeedVariant] ? $t(SPEED_NAMES[oldId as SpeedVariant]) : displayName(useStore.getState().modules.find((m) => m.id === oldId)?.name ?? oldId);
          const box = jointBox(curTarget);
          addBlock(row, oldId, oldLabel, box.left + box.width + 16, box.top + (row === 'pop' ? 46 : 112));
        }
        const nextList = insertIntoJoint(removeJoints(item, curList), item, zoneId, row);
        if (item.fromPool && (row === 'pop' || row === 'speed')) {
          const curPools = useAutoEdit.getState().pools ?? [];
          useAutoEdit.getState().set({
            pools: removePools(item, curPools),
          });
        }
        const curSong = aeSong(useStore.getState(), useAutoEdit.getState());
        if (curSong) useAutoEdit.getState().set({ song: { ...curSong, jointCards: nextList } });
        if (item.detachedId) setLoose((lb) => lb.filter((b) => b.id !== item.detachedId));
      };
      const needsRender = !!targetCard.zoneId || !!item.fromZone || !!list.find((c) => c.id === item.fromJoint)?.zoneId;
      if (needsRender) void editZoneCells(applyJoint, 'joints');
      else applyJoint();
      setSelectedLoose(null);
      return;
    }

    const target = zones.find((z) => z.id === zoneId);
    if (!target) return;

    if (row === 'pop') return;
    if (blockLocked(target, row, board?.locks) || sourceLocked(item, zones, getJointCards(), board?.locks)) return;

    if (item.fromZone === zoneId && item.kind === row) {
      const block = filledZone(target, zoneTemplate(useAutoEdit.getState()));
      if (row === 'fx') {
        const oldIdx = block.fx.findIndex((fx) => fx.moduleId === item.value);
        if (oldIdx === -1) return;
        const nextFx = [...block.fx];
        const [moved] = nextFx.splice(oldIdx, 1);
        const toIdx = insertIndex === undefined ? nextFx.length : Math.max(0, Math.min(nextFx.length, oldIdx < insertIndex ? insertIndex - 1 : insertIndex));
        if (toIdx === oldIdx) return;
        nextFx.splice(toIdx, 0, moved);
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === zoneId ? { ...z, fx: nextFx } : z)), row);
      } else {
        const raw = Object.entries(block[row].w);
        const entries: [string, number][] = raw[0]?.[0] === '*' || !('*' in block[row].w) ? raw : [['*', block[row].w['*']], ...raw.filter(([k]) => k !== '*')];
        const oldIdx = entries.findIndex(([k]) => k === item.value);
        if (oldIdx === -1) return;
        const [moved] = entries.splice(oldIdx, 1);
        const minIdx = entries[0]?.[0] === '*' ? 1 : 0;
        const toIdx = insertIndex === undefined ? entries.length : Math.max(minIdx, Math.min(entries.length, oldIdx < insertIndex ? insertIndex - 1 : insertIndex));
        if (toIdx === oldIdx) return;
        entries.splice(toIdx, 0, moved);
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === zoneId ? { ...z, [row]: { ...block[row], w: Object.fromEntries(entries) } } : z)), row);
      }
      return;
    }

    void editZoneCells(() => {
      if (item.fromJoint && row === 'speed') {
        const curSong = aeSong(useStore.getState(), useAutoEdit.getState());
        const list = getJointCards();
        const fj = list.find((c) => c.id === item.fromJoint);
        if (curSong && fj && !fj.locked) {
          useAutoEdit.getState().set({ song: { ...curSong, jointCards: removeJoints(item, list) } });
        }
      }
      if (item.fromPool) {
        const curPools = useAutoEdit.getState().pools ?? [];
        useAutoEdit.getState().set({
          pools: removePools(item, curPools),
        });
      }
      editZones((list) => list.map((z) => {
        const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
        if (z.id === item.fromZone && z.id !== zoneId) return removeZones(item, [z])[0];
        if (z.id !== zoneId) return z;
        const sourceRemoved: AeZone = z.id === item.fromZone && item.kind !== row ? removeZones(item, [z])[0] : z;
        return insertIntoZone(sourceRemoved, block, item, row, insertIndex);
      }));
      if (item.detachedId) setLoose((list) => list.filter((b) => b.id !== item.detachedId));
    }, row);
    setSelectedLoose(null);
  };
  poolDropRef.current = (event: Event) => {
    const { payload, poolId, index, label } = (event as CustomEvent<{
      payload: DragPayload; poolId: string; index?: number; label?: string;
    }>).detail;
    const pool = (useAutoEdit.getState().pools ?? []).find((p) => p.id === poolId);
    if (!pool) return;
    let value: string;
    let name: string;
    if (payload.kind === 'anim' && pool.kind === 'pop' && isAutoAnim(payload.id)) {
      value = payload.id; name = label ?? animDisplayName(value);
    } else if (payload.kind === 'module' && (pool.kind === 'tr' && payload.moduleKind === 'transition' ||
      pool.kind === 'speed' && payload.moduleKind === 'remap' && payload.id !== 'remap-none' && payload.id !== 'remap-beat')) {
      value = pool.kind === 'speed' ? beatVariantOf(payload.id) ?? payload.id : payload.id;
      const module = useStore.getState().modules.find((item) => item.id === payload.id);
      name = pool.kind === 'speed' && SPEED_NAMES[value as SpeedVariant] ? $t(SPEED_NAMES[value as SpeedVariant])
        : label ?? displayName(module?.name ?? value);
    } else return;
    if (value in pool.w) return;
    insertBlock({ kind: pool.kind, value, label: name }, poolId, index, false, pool.kind, true);
  };

  const detachBlock = (item: BlockToken, x: number, y: number) => {
    if (item.detachedId) {
      setLoose((list) => list.map((b) => b.id === item.detachedId ? { ...b, x, y } : b));
      return;
    }
    if (item.fromPool) {
      const id = uid();
      void editZoneCells(() => {
        const curPools = useAutoEdit.getState().pools ?? [];
        useAutoEdit.getState().set({
          pools: removePools(item, curPools),
        });
        setLoose((lb) => [...lb, { ...item, fromZone: undefined, fromJoint: undefined, fromPool: undefined, detachedId: undefined, id, x, y, width: item.kind === 'pop' ? 180 : 320 }]);
      }, item.kind);
      setSelectedLoose(id);
      return;
    }
    if (item.fromJoint) {
      const song = aeSong(useStore.getState(), useAutoEdit.getState());
      const list = getJointCards();
      const fj = list.find((c) => c.id === item.fromJoint);
      if (!song || !fj || fj.locked) return;
      const id = uid();
      const apply = () => {
        useAutoEdit.getState().set({
          song: { ...song, jointCards: removeJoints(item, list) },
        });
        setLoose((lb) => [...lb, { ...item, fromZone: undefined, fromJoint: undefined, detachedId: undefined, id, x, y, width: item.kind === 'pop' ? 180 : 320 }]);
      };
      if (fj.zoneId) void editZoneCells(apply, 'joints');
      else apply();
      setSelectedLoose(id);
      return;
    }
    if (item.kind === 'pop') return;
    const from = zones.find((z) => z.id === item.fromZone);
    if (!from || sourceLocked(item, zones, getJointCards(), board?.locks)) return;
    const kind = item.kind;
    const id = uid();
    void editZoneCells(() => {
      editZones((list) => removeZones(item, list));
      setLoose((list) => [...list, { ...item, fromZone: undefined, fromJoint: undefined, detachedId: undefined, id, x, y, width: 320 }]);
    }, kind);
    setSelectedLoose(id);
  };

  return { insertBlock, detachBlock };
}
