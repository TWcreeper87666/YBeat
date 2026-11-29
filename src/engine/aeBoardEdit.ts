import { create } from 'zustand';
import { $t } from '../i18n';
import { useStore } from '../store';
import type { EditPlan } from './autoEdit';
import { aeSong, useAutoEdit, type AeBoard } from './autoEditSettings';
import { cachedPrep, canReplaceLast, placePlan, planBoard, prepareAutoEdit, type Prep } from './autoEditApply';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { confirmDialog, toast } from '../ui/uiStore';

export type BoardSelection =
  | { kind: 'cut' | 'shot' | 'pop' | 'speed' | 'overlay'; beats: number[]; lane?: number }
  | { kind: 'zone' | 'track'; id: string }
  | null;
export type BoardReroll = { cuts?: boolean; shots?: boolean; tr?: boolean; fx?: boolean; all?: boolean };
interface BoardState {
  prep: Prep | null;
  plan: EditPlan | null;
  board: AeBoard | null;
  selection: BoardSelection;
  snap: number;
  preparing: boolean;
  error: string | null;
  select: (selection: BoardSelection) => void;
  setSnap: (snap: number) => void;
}
export const useAeBoardEdit = create<BoardState>((set) => ({
  prep: null, plan: null, board: null, selection: null, snap: 1, preparing: false, error: null,
  select: (selection) => {
    set({ selection });
    // 編排和時間軸的選取只留一個（屬性分頁顯示最後選的那個）
    if (selection && useStore.getState().selection) useStore.setState({ selection: null, selected: [] });
  },
  setSnap: (snap) => set({ snap }),
}));
useStore.subscribe((s, p) => {
  if (s.selection && s.selection !== p.selection && useAeBoardEdit.getState().selection) useAeBoardEdit.setState({ selection: null });
});


let preparing: Promise<void> | null = null;
let approvedTake: string | null = null;
function refresh(prep: Prep) {
  const song = aeSong(useStore.getState(), useAutoEdit.getState());
  const { board, plan } = planBoard(prep, song?.board?.n === prep.n ? song.board : undefined);
  useAeBoardEdit.setState({ prep, board, plan, error: null });
}

export function ensurePrep(): Promise<void> {
  if (preparing) return preparing;
  if (!aeSong(useStore.getState(), useAutoEdit.getState())) return Promise.resolve();
  const cached = cachedPrep();
  if (cached && useAeBoardEdit.getState().prep === cached) return Promise.resolve();
  useAeBoardEdit.setState({ preparing: true, error: null });
  preparing = (async () => {
    try {
      const prep = cached ?? await prepareAutoEdit(() => {}, undefined, { director: false });
      if ('error' in prep) throw new Error(prep.error);
      refresh(prep);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      useAeBoardEdit.setState({ error: message });
      toast($t('編排失敗：{0}', message), 'error');
    } finally {
      useAeBoardEdit.setState({ preparing: false });
      preparing = null;
    }
  })();
  return preparing;
}

useAutoEdit.subscribe((state, prev) => {
  if (state.song?.board === prev.song?.board && state.song?.mediaId === prev.song?.mediaId &&
      state.song?.a === prev.song?.a && state.song?.b === prev.song?.b) return;
  const prep = useAeBoardEdit.getState().prep;
  if (prep && cachedPrep() === prep) refresh(prep);
  else useAeBoardEdit.setState({ prep: null, board: null, plan: null });
});

export async function editBoard(next: AeBoard, reroll: BoardReroll = {}): Promise<boolean> {
  const prep = useAeBoardEdit.getState().prep;
  const take = useAutoEdit.getState().lastTake;
  if (!prep || !take) return false;
  const force = !canReplaceLast();
  if (force && approvedTake !== take.id) {
    const ok = await confirmDialog({
      title: $t('時間軸上的這一版改過了'), message: $t('繼續編排會蓋掉時間軸上的修改。'), ok: $t('用編排蓋掉'),
    });
    if (!ok) return false;
    approvedTake = take.id;
  }
  try {
    const result = planBoard(prep, next, reroll);
    beginHistoryTransaction();
    let ok = false;
    try {
      const placed = placePlan(prep, result.plan, true, force);
      if ('error' in placed) throw new Error(placed.error);
      const song = useAutoEdit.getState().song;
      if (song) useAutoEdit.getState().set({ song: { ...song, board: result.board } });
      ok = true;
    } finally { endHistoryTransaction(ok); }
    return true;
  } catch (e) {
    toast($t('編排失敗：{0}', e instanceof Error ? e.message : e), 'error');
    return false;
  }
}

export function snapBeat(beat: number, n: number, snap: number, alt = false): number {
  const value = alt || !snap ? beat : Math.round(beat * snap) / snap;
  return Math.max(0.125, Math.min(n - 0.125, value));
}

export function moveBoardCut(board: AeBoard, from: number, to: number): AeBoard | null {
  const i = board.cuts.findIndex((cut) => cut.b === from);
  if (i < 0 || to <= (board.cuts[i - 1]?.b ?? 0) + 0.125 || to >= (board.cuts[i + 1]?.b ?? board.n) - 0.125) return null;
  return { ...board,
    cuts: board.cuts.map((cut, j) => j === i ? { b: to, pin: true } : cut),
    shots: board.shots.map((shot) => shot.b0 === from ? { ...shot, b0: to } : shot),
  };
}
