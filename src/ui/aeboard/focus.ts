import { editBoard, useAeBoardEdit } from '../../engine/aeBoardEdit';

let focused = false;
export const aeBoardFocused = () => focused && !!useAeBoardEdit.getState().prep;

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    focused = !!(e.target as Element | null)?.closest?.('.aeb-panel');
  }, true);
}

export function boardKey(e: KeyboardEvent): boolean {
  if (!aeBoardFocused()) return false;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && ['z', 'y', 's'].includes(k)) return false;
  if (!mod && !e.altKey && [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return false;
  const structural = e.key === 'Delete' || e.key === 'Backspace' ||
    (mod && ['a', 'c', 'v', 'd', 'x', 'b'].includes(k)) ||
    (!mod && !e.altKey && ['s', 'q', 'w'].includes(k)) ||
    ((mod || e.altKey) && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key));
  if (!structural) return false;
  e.preventDefault();
  const { board, selection, select } = useAeBoardEdit.getState();
  if (mod && k === 'a' && board) select({ kind: 'cut', beats: board.cuts.map((c) => c.b) });
  if ((e.key === 'Delete' || e.key === 'Backspace') && selection?.kind === 'cut' && board) {
    void editBoard({ ...board,
      cuts: board.cuts.filter((c) => !selection.beats.includes(c.b)),
      shots: board.shots.filter((shot) => !selection.beats.includes(shot.b0)),
    }).then((ok) => { if (ok) select(null); });
  }
  return true;
}
