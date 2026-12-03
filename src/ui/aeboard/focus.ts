import { useSession } from '../../sessionStore';
import { useStore, uid } from '../../store';
import { editZoneCells, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { currentZones, editZones, songSource, zoneBeat, zoneTime } from '../../engine/autoEditApply';
import { zoneSeeds } from '../../engine/aeBlocks';
import { blockLocked } from '../../engine/aeBlocks';
import { useAutoEdit } from '../../engine/autoEditSettings';
import { blocksOf } from '../../engine/takes';
import { useTakeScope } from '../takeScope';
import { timelineTimeBeat } from './beatView';

export const aeBoardFocused = () => !!document.activeElement?.closest('.aeb-canvas-viewport') && !!useAeBoardEdit.getState().view;

export function boardKey(e: KeyboardEvent): boolean {
  if (!aeBoardFocused() || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return false;
  const { selection, view, select, board } = useAeBoardEdit.getState();
  if (e.key === '\\' && !e.ctrlKey && !e.metaKey) { window.dispatchEvent(new Event('ae-board-fit')); e.preventDefault(); return true; }
  if (e.key === 'Escape' && selection) { select(null); e.preventDefault(); return true; }
  const zones = currentZones().list;
  if ((e.key === 'Delete' || e.key === 'Backspace') && (selection?.kind === 'column' || selection?.kind === 'zone')) {
    const id = 'zoneId' in selection ? selection.zoneId : selection.id;
    const at = zones.findIndex((z) => z.id === id);
    if (at > 0 && !blockLocked(zones[at], 'cuts', board?.locks) && !zones[at].locks?.includes('all')) { const zone = zones[at], prev = zones[at - 1];
      void editZoneCells(() => editZones((list) => list.filter((z) => z.id !== id).map((z) => z.id === prev.id ? { ...z, t1: zone.t1 } : z)), 'cuts')
        .then(() => select(null)); }
    e.preventDefault(); return true;
  }
  const split = !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 's' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b';
  if (!split || e.altKey || !view) return false;
  const src = songSource(useStore.getState(), view.song);
  if (!src) return false;
  const scope = useTakeScope.getState();
  const take = useAutoEdit.getState().lastTake;
  const block = take ? blocksOf(useStore.getState().clips, take.id)[0] : undefined;
  const start = scope.id === take?.id ? 0 : block ? block.start - block.in : 0;
  const beat = timelineTimeBeat(src, scope.id === take?.id ? scope.time : useSession.getState().time, start);
  const zone = zones.find((z) => beat > zoneBeat(z.t0, src.beats, view.song.b) + .1 && beat < zoneBeat(z.t1, src.beats, view.song.b) - .1);
  if (zone && !zone.locks?.includes('all')) { const id = uid(), t = zoneTime(beat, src.beats, view.song.b);
    void editZoneCells(() => editZones((list) => list.flatMap((z) => z.id === zone.id ?
      [{ ...z, t1: t }, { ...z, id, t0: t, seeds: zoneSeeds() }] : [z])), 'cuts').then(() => select({ kind: 'column', zoneId: id })); }
  e.preventDefault(); return true;
}
