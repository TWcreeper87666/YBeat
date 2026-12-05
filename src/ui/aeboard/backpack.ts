import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../../store';
import type { BoardClipboard } from './boardClipboard';
import type { BlockKind, BlockToken } from './canvasShared';

export type BackpackData = Exclude<BoardClipboard, { kind: 'mediaSets' | 'section' }>;
export type BackpackItem = { id: string; name: string; savedAt: number; data: BackpackData };
export type BackpackPiece = { itemId: string; kind: BlockKind; value: string; cardId?: string; index?: number };

/** 權重表裡一塊的樣子：跟畫布上的 WeightRows 一樣（百分比 = 佔整列權重的比例） */
function weightPiece(kind: BlockKind, value: string, w: Record<string, number>, label: (kind: BlockKind, value: string) => string): BlockToken {
  const total = Object.values(w).reduce((sum, v) => sum + Math.max(0, v), 0);
  return { kind, value, label: label(kind, value), weight: w[value], percent: total ? Math.max(0, w[value]) / total * 100 : 0 };
}

/** label：積木顯示名稱（畫布用 pieceLabel；沒給就用 id） */
export function backpackPiece(item: BackpackItem, ref: BackpackPiece, label: (kind: BlockKind, value: string) => string = (_k, v) => v): BlockToken | null {
  const data = item.data;
  if (data.kind === 'piece') return data.piece.kind === ref.kind && data.piece.value === ref.value ? data.piece : null;
  const loose = data.kind === 'loose' ? data.items : data.kind === 'multi' ? data.loose ?? [] : [];
  const block = loose.find((b) => b.id === ref.cardId && b.kind === ref.kind && b.value === ref.value);
  if (block) return { kind: block.kind, value: block.value, label: block.label, weight: block.weight, percent: block.percent, fx: block.fx };
  const pools = data.kind === 'pools' ? data.items : data.kind === 'multi' ? data.pools ?? [] : [];
  const pool = pools.find((p) => p.id === ref.cardId && p.kind === ref.kind);
  if (pool && ref.value in pool.w) return weightPiece(ref.kind, ref.value, pool.w, label);
  const joints = data.kind === 'jointCards' ? data.items : data.kind === 'multi' ? data.jointCards ?? [] : [];
  const joint = joints.find((j) => j.id === ref.cardId);
  if (joint && (ref.kind === 'pop' || ref.kind === 'speed') && ref.value in joint[ref.kind])
    return weightPiece(ref.kind, ref.value, joint[ref.kind], label);
  if (data.kind === 'zone') {
    if (ref.kind === 'fx') { const fx = data.zone.fx[ref.index ?? -1]; return fx?.moduleId === ref.value ? { kind: 'fx', value: ref.value, label: label('fx', ref.value), fx } : null; }
    if ((ref.kind === 'tr' || ref.kind === 'speed') && ref.value in data.zone[ref.kind].w)
      return weightPiece(ref.kind, ref.value, data.zone[ref.kind].w, label);
  }
  return null;
}

export function backpackAccepts(item: BackpackItem, kind: BlockKind, cardId?: string): boolean {
  const data = item.data;
  if (data.kind === 'zone') return kind !== 'pop';
  const pools = data.kind === 'pools' ? data.items : data.kind === 'multi' ? data.pools ?? [] : [];
  if (pools.some((p) => p.id === cardId && p.kind === kind)) return true;
  const joints = data.kind === 'jointCards' ? data.items : data.kind === 'multi' ? data.jointCards ?? [] : [];
  return joints.some((j) => j.id === cardId && (kind === 'pop' || kind === 'speed'));
}

function insertWeight(w: Record<string, number>, piece: BlockToken, index?: number) {
  const entries = Object.entries(w).filter(([id]) => id !== piece.value);
  entries.splice(Math.max(0, Math.min(entries.length, index ?? entries.length)), 0, [piece.value, piece.weight ?? 1]);
  return Object.fromEntries(entries);
}

export function insertBackpackPiece(data: BackpackData, piece: BlockToken, cardId?: string, index?: number): BackpackData {
  if (data.kind === 'zone') {
    if (piece.kind === 'pop') return data;
    if (piece.kind === 'fx') { const fx = [...data.zone.fx]; fx.splice(Math.max(0, Math.min(fx.length, index ?? fx.length)), 0,
      piece.fx ?? { moduleId: piece.value, when: 'cut', chance: 1 }); return { ...data, zone: { ...data.zone, fx } }; }
    const row = data.zone[piece.kind];
    return { ...data, zone: { ...data.zone, [piece.kind]: { ...row, w: insertWeight(row.w, piece, index) } } };
  }
  if (data.kind === 'pools' || data.kind === 'multi') {
    const pools = data.kind === 'pools' ? data.items : data.pools ?? [];
    if (pools.some((p) => p.id === cardId && p.kind === piece.kind)) {
      const next = pools.map((p) => p.id === cardId ? { ...p, w: insertWeight(p.w, piece, index) } : p);
      return data.kind === 'pools' ? { ...data, items: next } : { ...data, pools: next };
    }
  }
  if (data.kind === 'jointCards' || data.kind === 'multi') {
    const joints = data.kind === 'jointCards' ? data.items : data.jointCards ?? [];
    if ((piece.kind === 'pop' || piece.kind === 'speed') && joints.some((j) => j.id === cardId)) {
      const next = joints.map((j) => j.id === cardId ? { ...j, [piece.kind]: { [piece.value]: piece.weight ?? 1 } } : j);
      return data.kind === 'jointCards' ? { ...data, items: next } : { ...data, jointCards: next };
    }
  }
  return data;
}

export function removeBackpackPiece(data: BackpackData, ref: BackpackPiece): BackpackData {
  if (data.kind === 'piece') return data;
  if (data.kind === 'zone') {
    if (ref.kind === 'fx') return { ...data, zone: { ...data.zone, fx: data.zone.fx.filter((_, i) => i !== ref.index) } };
    if (ref.kind === 'pop') return data;
    const w = { ...data.zone[ref.kind].w }; delete w[ref.value];
    return { ...data, zone: { ...data.zone, [ref.kind]: { ...data.zone[ref.kind], w } } };
  }
  if (data.kind === 'loose') return { ...data, items: data.items.filter((b) => b.id !== ref.cardId) };
  if (data.kind === 'multi' && data.loose?.some((b) => b.id === ref.cardId))
    return { ...data, loose: (data.loose ?? []).filter((b) => b.id !== ref.cardId) };
  if (data.kind === 'pools' || data.kind === 'multi') {
    const pools = data.kind === 'pools' ? data.items : data.pools ?? [];
    if (pools.some((p) => p.id === ref.cardId && p.kind === ref.kind)) {
      const next = pools.map((p) => { if (p.id !== ref.cardId) return p; const w = { ...p.w }; delete w[ref.value]; return { ...p, w }; });
      return data.kind === 'pools' ? { ...data, items: next } : { ...data, pools: next };
    }
  }
  if ((data.kind === 'jointCards' || data.kind === 'multi') && (ref.kind === 'pop' || ref.kind === 'speed')) {
    const joints = data.kind === 'jointCards' ? data.items : data.jointCards ?? [];
    const next = joints.map((j) => j.id === ref.cardId ? { ...j, [ref.kind]: {} } : j);
    return data.kind === 'jointCards' ? { ...data, items: next } : { ...data, jointCards: next };
  }
  return data;
}

export function backpackData(clip: BoardClipboard | null): BackpackData | null {
  if (!clip || clip.kind === 'mediaSets' || clip.kind === 'section') return null;
  if (clip.kind === 'zone') {
    const { mediaSetId: _mediaSetId, ...zone } = clip.zone;
    return { kind: 'zone', zone: structuredClone(zone) };
  }
  if (clip.kind === 'piece') {
    const { detachedId: _detachedId, fromZone: _fromZone, fromJoint: _fromJoint, fromPool: _fromPool, ...piece } = clip.piece;
    return { kind: 'piece', piece: structuredClone(piece) };
  }
  if (clip.kind === 'multi') {
    const { mediaSets: _mediaSets, ...rest } = clip;
    if (!rest.pools?.length && !rest.jointCards?.length && !rest.loose?.length) return null;
    return structuredClone(rest);
  }
  return structuredClone(clip);
}

export const useBackpack = create<{ items: BackpackItem[]; add: (name: string, clip: BoardClipboard | null) => void; update: (id: string, change: (data: BackpackData) => BackpackData) => void; rename: (id: string, name: string) => void; remove: (id: string) => void; duplicate: (id: string) => void; insertPiece: (id: string, piece: BlockToken, cardId?: string, index?: number) => void; removePiece: (ref: BackpackPiece) => void }>()(
  persist((set) => ({
    items: [],
    add: (name, clip) => { const data = backpackData(clip); if (data) set((s) => ({ items: [{ id: uid(), name, savedAt: Date.now(), data }, ...s.items] })); },
    update: (id, change) => set((s) => ({ items: s.items.map((item) => item.id === id
      ? { ...item, data: backpackData(change(structuredClone(item.data))) ?? item.data } : item) })),
    rename: (id, name) => set((s) => ({ items: s.items.map((item) => {
      if (item.id !== id) return item;
      const nextName = name.trim() || item.name;
      const data = item.data.kind === 'pools' && item.data.items.length === 1
        ? { ...item.data, items: [{ ...item.data.items[0], name: nextName }] }
        : item.data.kind === 'jointCards' && item.data.items.length === 1
          ? { ...item.data, items: [{ ...item.data.items[0], name: nextName }] }
          : item.data;
      return { ...item, name: nextName, data };
    }) })),
    remove: (id) => set((s) => ({ items: s.items.filter((item) => item.id !== id) })),
    duplicate: (id) => set((s) => { const item = s.items.find((entry) => entry.id === id); return item
      ? { items: [{ ...structuredClone(item), id: uid(), savedAt: Date.now() }, ...s.items] } : s; }),
    insertPiece: (id, piece, cardId, index) => set((s) => ({ items: s.items.map((item) => item.id === id && backpackAccepts(item, piece.kind, cardId)
      ? { ...item, data: insertBackpackPiece(item.data, piece, cardId, index) } : item) })),
    removePiece: (ref) => set((s) => ({ items: s.items.flatMap((item) => {
      if (item.id !== ref.itemId) return [item];
      if (item.data.kind === 'piece') return [];
      const data = removeBackpackPiece(item.data, ref);
      if (data.kind === 'loose' && !data.items.length) return [];
      if (data.kind === 'multi' && !data.pools?.length && !data.jointCards?.length && !data.loose?.length) return [];
      return [{ ...item, data }];
    }) })),
  }), { name: 'ybeat.aeBackpack', version: 1, partialize: (s) => ({ items: s.items }) }),
);
