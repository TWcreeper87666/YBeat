import type { BlockKind, BlockToken } from './canvasShared';
import { backpackAccepts, useBackpack } from './backpack';

export type BackpackDrop = { itemId: string; cardId?: string; kind: BlockKind; index: number };

export function fieldInsertIndex(slot: HTMLElement, y: number): number {
  return Array.from(slot.querySelectorAll<HTMLElement>('.aeb-piece[data-piece-id]'))
    .filter((piece) => { const rect = piece.getBoundingClientRect(); return y > rect.top + rect.height / 2; }).length;
}

export function backpackDropAt(token: BlockToken, x: number, y: number): BackpackDrop | null {
  const elements = document.elementsFromPoint(x, y);
  const direct = elements.find((el): el is HTMLElement => el instanceof HTMLElement &&
    el.matches('.aeb-backpack .aeb-block-slot[data-backpack-item][data-slot-kind]'));
  const card = elements.find((el): el is HTMLElement => el instanceof HTMLElement && !!el.closest('.aeb-backpack :is(.aeb-settings-card, .aeb-canvas-card)'))
    ?.closest<HTMLElement>('.aeb-backpack :is(.aeb-settings-card, .aeb-canvas-card)');
  const slot = direct ?? card?.querySelector<HTMLElement>(`.aeb-block-slot[data-backpack-item][data-slot-kind="${token.kind}"]`);
  if (!slot || slot.dataset.slotKind !== token.kind) return null;
  const itemId = slot.dataset.backpackItem!;
  const cardId = slot.dataset.backpackCard;
  const item = useBackpack.getState().items.find((entry) => entry.id === itemId);
  return item && backpackAccepts(item, token.kind, cardId)
    ? { itemId, cardId, kind: token.kind, index: fieldInsertIndex(slot, y) } : null;
}

export const backpackDropRef: { current: BackpackDrop | null; notify: (() => void) | null } = { current: null, notify: null };
export function setBackpackDrop(drop: BackpackDrop | null) {
  const old = backpackDropRef.current;
  if (old?.itemId === drop?.itemId && old?.cardId === drop?.cardId && old?.kind === drop?.kind && old?.index === drop?.index) return;
  backpackDropRef.current = drop;
  backpackDropRef.notify?.();
}
