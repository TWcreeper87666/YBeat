import { useSession } from '../../sessionStore';
import { useStore } from '../../store';
import { useAeBoardEdit } from '../../engine/aeBoardEdit';
import { songSource } from '../../engine/autoEditApply';
import { useAutoEdit } from '../../engine/autoEditSettings';
import { blocksOf } from '../../engine/takes';
import { useTakeScope } from '../takeScope';
import { beatTimelineTime } from './beatView';

import { keyScope } from '../keyScope';

export const aeBoardFocused = () => (keyScope() === 'aeboard' || !!document.activeElement?.closest('.aeb-panel')) && !!useAeBoardEdit.getState().view;

export function boardKey(e: KeyboardEvent): boolean {
  if (!aeBoardFocused() || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return false;
  const { selection, view, plan, select, board } = useAeBoardEdit.getState();
  if (e.key === '\\' && !e.ctrlKey && !e.metaKey) { window.dispatchEvent(new Event('ae-board-fit')); e.preventDefault(); return true; }
  if (e.key === 'Escape' && selection) { select(null); e.preventDefault(); return true; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    if (selection?.kind === 'shot' && plan?.shots.length && view) {
      const shots = plan.shots;
      const cur = shots.findIndex((s) => selection.beats.includes(s.b0));
      const nextIdx = e.key === 'ArrowRight'
        ? (cur < 0 ? 0 : Math.min(shots.length - 1, cur + 1))
        : (cur < 0 ? shots.length - 1 : Math.max(0, cur - 1));
      const shot = shots[nextIdx];
      select({ kind: 'shot', beats: [shot.b0] });
      const src = songSource(useStore.getState(), view.song);
      if (src) {
        const scope = useTakeScope.getState();
        const take = useAutoEdit.getState().lastTake;
        const block = take ? blocksOf(useStore.getState().clips, take.id)[0] : undefined;
        const start = scope.id === take?.id ? 0 : block ? block.start - block.in : 0;
        const nextTime = beatTimelineTime(src, shot.b0, start);
        if (scope.id === take?.id) scope.setTime(nextTime); else useSession.getState().setTime(nextTime);
      }
    }
    return true;
  }
  return false;
}
