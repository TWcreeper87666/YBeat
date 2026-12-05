import React from 'react';
import { flushSync } from 'react-dom';
import { liftDraggedCard } from '../dragActual';
import { blockLocked } from '../../engine/aeBlocks';
import type { AeJointCard, AeZone } from '../../engine/autoEditSettings';
import type { AeBoard } from '../../engine/autoEditSettings';
import { sourceLocked } from './pieceOps';
import type { BlockKind, BlockToken, DropHint, PieceDrag } from './canvasShared';
import { backpackDropAt, setBackpackDrop } from './fieldDrop';
import { clearTrash, hoverTrash, overTrash } from './trash';

export function usePieceDrag({ zones, jointCards, board, getJointCards, setSelectedLoose, setPieceDrag, viewport, cameraRef, cameraChanged, insertBlock, detachBlock, onBackpack, onTrash }: {
  zones: AeZone[]; jointCards: AeJointCard[]; board: AeBoard | null | undefined;
  getJointCards: () => AeJointCard[];
  setSelectedLoose: React.Dispatch<React.SetStateAction<string | null>>;
  setPieceDrag: React.Dispatch<React.SetStateAction<PieceDrag | null>>;
  viewport: React.RefObject<HTMLDivElement | null>;
  cameraRef: { current: { x: number; y: number; zoom: number } };
  cameraChanged: { current: (() => void) | null };
  insertBlock: (item: BlockToken, zoneId: string, insertIndex?: number, isJoint?: boolean, targetKind?: BlockKind, isPool?: boolean) => void;
  detachBlock: (item: BlockToken, x: number, y: number) => void;
  onBackpack: (token: BlockToken, target: ReturnType<typeof backpackDropAt>) => void;
  onTrash: (token: BlockToken) => void;
}) {
  return (token: BlockToken, e: React.PointerEvent<HTMLElement>): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, .dragnum')) return;
    const lockedSource = sourceLocked(token, zones, getJointCards(), board?.locks);
    e.stopPropagation();
    const piece = e.currentTarget;
    const rect = piece.getBoundingClientRect();
    const grabX = e.clientX - rect.left, grabY = e.clientY - rect.top;
    const grabCanvasX = grabX / cameraRef.current.zoom, grabCanvasY = grabY / cameraRef.current.zoom;
    const x0 = e.clientX, y0 = e.clientY;
    let active = false;
    let lifted: ReturnType<typeof liftDraggedCard> = null;
    let lastPointer = { x: x0, y: y0 };
    let lastDrop: DropHint | null = null;
    const backpack = document.querySelector<HTMLElement>('.aeb-backpack');
    const overBackpack = (x: number, y: number) => {
      const r = backpack?.getBoundingClientRect();
      return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    type CachedSlot = { zoneId: string; kind: BlockKind; locked: boolean; joint: boolean; pool: boolean; rect: DOMRect; midpoints: number[] };
    let cachedSlots: CachedSlot[] = [];
    const buildCache = () => {
      cachedSlots = [];
      const selector = token.value === '*'
        ? '.aeb-block-slot[data-slot-kind="tr"], .aeb-block-slot[data-slot-kind="speed"], .aeb-block-slot[data-slot-kind="fx"]'
        : `.aeb-block-slot[data-slot-kind="${token.kind}"]`;
      for (const slot of document.querySelectorAll<HTMLElement>(selector)) {
        const zoneId = slot.dataset.aeZone;
        if (!zoneId || slot.closest('[data-drag-shell]')) continue;
        const kind = slot.dataset.slotKind as BlockKind;
        const isJoint = slot.dataset.aeJoint === '1';
        const isPool = slot.dataset.aePool === '1';
        if (token.value === '*' && (isJoint || isPool)) continue;
        const midpoints = Array.from(slot.querySelectorAll<HTMLElement>('.aeb-piece[data-piece-id]')).map((el) => {
          const pr = el.getBoundingClientRect();
          return pr.top + pr.height / 2;
        });
        if (isPool) {
          const body = slot.closest<HTMLElement>('.aeb-pool-body');
          const sr = slot.getBoundingClientRect();
          const br = body?.getBoundingClientRect() ?? sr;
          const rect = new DOMRect(Math.max(sr.left, br.left), Math.max(sr.top, br.top),
            Math.max(0, Math.min(sr.right, br.right) - Math.max(sr.left, br.left)),
            Math.max(0, Math.min(sr.bottom, br.bottom) - Math.max(sr.top, br.top)));
          if (!rect.width || !rect.height) continue;
          cachedSlots.push({ zoneId, kind, locked: false, joint: false, pool: true, rect, midpoints });
          continue;
        }
        if (isJoint) {
          const card = jointCards.find((c) => c.id === zoneId);
          const lz = card?.zoneId ? zones.find((z) => z.id === card.zoneId) : undefined;
          const locked = !card || !!card.locked || (!!lz && blockLocked(lz, 'joints', board?.locks));
          cachedSlots.push({ zoneId, kind, locked, joint: true, pool: false, rect: slot.getBoundingClientRect(), midpoints: [] });
          continue;
        }
        const target = zones.find((z) => z.id === zoneId);
        const locked = token.kind === 'pop' || !target || blockLocked(target, kind === 'pop' ? 'joints' : kind, board?.locks);
        cachedSlots.push({ zoneId, kind, locked, joint: false, pool: false, rect: slot.getBoundingClientRect(), midpoints });
      }
    };
    const hitCached = (cx: number, cy: number): DropHint | null => {
      for (const s of cachedSlots) {
        const margin = s.pool ? 0 : 8;
        if (cx < s.rect.left - margin || cx > s.rect.right + margin || cy < s.rect.top - margin || cy > s.rect.bottom + margin) continue;
        let index = 0;
        for (const mid of s.midpoints) if (cy > mid) index++;
        return { zoneId: s.zoneId, kind: s.kind, index, locked: s.locked, joint: s.joint, pool: s.pool };
      }
      return null;
    };
    const sameDrop = (a: DropHint | null, b: DropHint | null) =>
      a === b || (!!a && !!b && a.zoneId === b.zoneId && a.kind === b.kind && a.index === b.index && a.locked === b.locked && a.joint === b.joint && a.pool === b.pool);
    const refreshDrop = () => {
      buildCache();
      const nextDrop = hitCached(lastPointer.x, lastPointer.y);
      if (!sameDrop(lastDrop, nextDrop)) {
        lastDrop = nextDrop;
        setPieceDrag({ token, drop: nextDrop });
      }
    };

    const move = (ev: PointerEvent) => {
      lastPointer = { x: ev.clientX, y: ev.clientY };
      if (!active) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        active = true;
        backpack?.classList.toggle('drop-target', overBackpack(ev.clientX, ev.clientY));
        hoverTrash(ev.clientX, ev.clientY);
        setBackpackDrop(overBackpack(ev.clientX, ev.clientY) ? backpackDropAt(token, ev.clientX, ev.clientY) : null);
        lifted = liftDraggedCard(piece, x0, y0, !!token.detachedId, cameraRef.current.zoom);
        lifted?.setScale(cameraRef.current.zoom);
        cameraChanged.current = () => {
          lifted?.setScale(cameraRef.current.zoom);
          refreshDrop();
        };
        viewport.current?.addEventListener('scroll', refreshDrop, true);
        buildCache();
        lifted?.move(ev.clientX, ev.clientY);
        if (token.detachedId) setSelectedLoose(token.detachedId);
        lastDrop = hitCached(ev.clientX, ev.clientY);
        setPieceDrag({ token, drop: lastDrop });
        return;
      }
      lifted?.move(ev.clientX, ev.clientY);
      backpack?.classList.toggle('drop-target', overBackpack(ev.clientX, ev.clientY));
      hoverTrash(ev.clientX, ev.clientY);
      setBackpackDrop(overBackpack(ev.clientX, ev.clientY) ? backpackDropAt(token, ev.clientX, ev.clientY) : null);
      const nextDrop = hitCached(ev.clientX, ev.clientY);
      if (!sameDrop(lastDrop, nextDrop)) {
        lastDrop = nextDrop;
        setPieceDrag({ token, drop: nextDrop });
      }
    };
    const end = (ev: PointerEvent) => {
      cameraChanged.current = null;
      viewport.current?.removeEventListener('scroll', refreshDrop, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      backpack?.classList.remove('drop-target');
      clearTrash();
      setBackpackDrop(null);
      if (!active) return;
      lastPointer = { x: ev.clientX, y: ev.clientY };
      lifted?.move(ev.clientX, ev.clientY);
      refreshDrop();
      // 拖曳副本遮住原方塊時，在同一次 render 提交來源與目標。
      try {
        flushSync(() => {
          setPieceDrag(null);
          if (ev.type === 'pointercancel') return;
          if (overTrash(ev.clientX, ev.clientY)) onTrash(token);
          else if (overBackpack(ev.clientX, ev.clientY)) {
            const target = backpackDropAt(token, ev.clientX, ev.clientY);
            onBackpack(token, target);
          } else if (lockedSource) return;
          else if (lastDrop && !lastDrop.locked) {
            insertBlock(token, lastDrop.zoneId, lastDrop.index, lastDrop.joint, lastDrop.kind, lastDrop.pool);
          } else if (!lastDrop && viewport.current) {
            const vr = viewport.current.getBoundingClientRect();
            if (ev.clientX >= vr.left && ev.clientX <= vr.right && ev.clientY >= vr.top && ev.clientY <= vr.bottom) {
              const cam = cameraRef.current;
              detachBlock(token, (ev.clientX - vr.left - cam.x) / cam.zoom - grabCanvasX,
                (ev.clientY - vr.top - cam.y) / cam.zoom - grabCanvasY);
            }
          }
        });
      } finally { lifted?.restore(); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

}
