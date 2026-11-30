import { create } from 'zustand';
import { $t } from '../i18n';
import { useStore } from '../store';
import type { EditPlan } from './autoEdit';
import { aeFootage, aeSong, useAutoEdit, type AeBoard, type AeSong, type Footage } from './autoEditSettings';
import { analyzeSource, cachedPrep, canReplaceLast, placePlan, planBoard, prepareAutoEdit, songSource, type Prep } from './autoEditApply';
import type { MusicInfo } from './musicAnalysis';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { useBeatAnalysis } from './beatAnalysis';
import { toast } from '../ui/uiStore';

export type BoardSelection =
  | { kind: 'cut' | 'shot' | 'pop' | 'speed' | 'overlay' | 'tr'; beats: number[]; lane?: number }
  | { kind: 'zone' | 'track'; id: string }
  | null;
export type BoardReroll = { cuts?: boolean; shots?: boolean; tr?: boolean; fx?: boolean; all?: boolean };
export type BoardView = { n: number; song: AeSong; music: MusicInfo | null; media: Footage[] };
interface BoardState {
  prep: Prep | null;
  view: BoardView | null;
  plan: EditPlan | null;
  board: AeBoard | null;
  selection: BoardSelection;
  snap: number;
  preparing: boolean;
  error: string | null;
  /** 鍵盤換了選取：編排要捲到這一拍（點選、拖曳不捲） */
  reveal: { beat: number; n: number } | null;
  select: (selection: BoardSelection) => void;
  setSnap: (snap: number) => void;
}
export const useAeBoardEdit = create<BoardState>((set) => ({
  prep: null, view: null, plan: null, board: null, selection: null, snap: 1, preparing: false, error: null, reveal: null,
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
export function refreshBoardView() {
  const s = useStore.getState(), st = useAutoEdit.getState();
  const song = aeSong(s, st), source = song && songSource(s, song);
  if (!song || !source) { useAeBoardEdit.setState({ view: null, board: null, plan: null, prep: null }); return; }
  const n = source.beats.length;
  const prep = cachedPrep();
  const valid = song.board?.n === n;
  const music = st.analysis?.key === `${song.mediaId}:${song.a}:${song.b - song.a}` ? st.analysis.info : prep?.music ?? null;
  const view = { n, song, music, media: aeFootage(s, st) };
  const derived = valid && !song.plan && prep ? planBoard(prep, song.board) : !valid && prep ? planBoard(prep) : null;
  useAeBoardEdit.setState({ view, board: valid ? song.board! : derived?.board ?? null,
    plan: valid ? song.plan ?? derived?.plan ?? null : derived?.plan ?? null,
    prep });
}
export async function loadBoardMusic() {
  const view = useAeBoardEdit.getState().view;
  if (!view || view.music) return;
  const source = songSource(useStore.getState(), view.song);
  if (!source) return;
  try {
    const music = await analyzeSource(source);
    if (useAeBoardEdit.getState().view?.song === view.song) useAeBoardEdit.setState({ view: { ...view, music } });
  } catch { /* full preparation reports analysis errors */ }
}
function refresh(prep: Prep) {
  useAeBoardEdit.setState({ prep, error: null });
  refreshBoardView();
}

export function ensurePrep(retry = 2): Promise<void> {
  if (preparing) return preparing;
  if (!aeSong(useStore.getState(), useAutoEdit.getState())) return Promise.resolve();
  const cached = cachedPrep();
  if (cached && useAeBoardEdit.getState().prep === cached) return Promise.resolve();
  useAeBoardEdit.setState({ preparing: true, error: null });
  let stale = false;
  preparing = (async () => {
    try {
      const prep = cached ?? await prepareAutoEdit(() => {}, undefined, { director: false });
      if ('error' in prep) throw new Error(prep.error);
      // 準備的時候素材變了（例如剛開專案、代理檔產生完）：這份作廢，用最新的再準備一次
      if (cachedPrep() === prep) refresh(prep); else stale = true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      useAeBoardEdit.setState({ error: message });
      toast($t('編排失敗：{0}', message), 'error');
    } finally {
      useAeBoardEdit.setState({ preparing: false });
      preparing = null;
    }
    if (stale && retry > 0) await ensurePrep(retry - 1);
  })();
  return preparing;
}

useAutoEdit.subscribe((state, prev) => {
  if (state.song !== prev.song || state.analysis !== prev.analysis || state.segs !== prev.segs || state.pick !== prev.pick) refreshBoardView();
});
useStore.subscribe((state, prev) => {
  if (state.media !== prev.media) refreshBoardView();
});
// 節拍分析好了（剛開專案時 AI 節拍晚一點才載入，拍數會變）：存下來的編排拍數對上了就直接用
useBeatAnalysis.subscribe((state, prev) => { if (state.ver !== prev.ver) refreshBoardView(); });
refreshBoardView();

/**
 * 只改動到的東西：重排之後，沒動到的部分照上一版的（不然改一個鏡頭的素材，後面的鏡頭都會換掉——抽素材是照順序的）。
 * - 鏡頭：範圍一樣、指定沒變 → 整個沿用（素材、起點、轉場、變速）；指定改了 → 用新的素材但轉場照舊；重抽鏡頭 / 轉場的照新的
 * - 跳出、特效方塊：切點沒變、自己的指定也沒變 → 沿用
 */
export function stablePlan(old: EditPlan, plan: EditPlan, ob: AeBoard, nb: AeBoard, reroll: BoardReroll, zones = false): EditPlan {
  if (reroll.all) return plan;
  const key = (s: { b0: number; b1: number }) => `${s.b0.toFixed(4)}|${s.b1.toFixed(4)}`;
  const olds = new Map(old.shots.map((s) => [key(s), s]));
  const pin = (b: AeBoard, b0: number) => JSON.stringify(b.shots.find((x) => Math.abs(x.b0 - b0) < 1e-6) ?? null);
  // 轉場區塊改了（新增、拿掉、改設定、重抽）：只有那幾塊裡的切點換成新的轉場
  const spanKey = (t: object) => JSON.stringify(t);
  const oldSpans = new Set((ob.trSpans ?? []).map(spanKey)), newSpans = new Set((nb.trSpans ?? []).map(spanKey));
  const changed = [...(ob.trSpans ?? []).filter((t) => !newSpans.has(spanKey(t))), ...(nb.trSpans ?? []).filter((t) => !oldSpans.has(spanKey(t)))];
  const trIn = (b: number) => changed.some((t) => b >= t.b0 && b < t.b1);
  const shots = reroll.shots ? plan.shots : plan.shots.map((s) => {
    const o = olds.get(key(s));
    if (!o) return s;
    const trChanged = trIn(s.b0);
    if (pin(ob, s.b0) !== pin(nb, s.b0)) return { ...s, transition: trChanged ? s.transition : o.transition };
    if (trChanged) return { ...o, transition: s.transition };
    // 分段改了：鏡頭照舊，轉場照分段的新設定
    return reroll.tr || zones ? { ...o, transition: s.transition } : o;
  });
  const sameCuts = ob.cuts.length === nb.cuts.length && ob.cuts.every((c, i) => Math.abs(c.b - nb.cuts[i].b) < 1e-6);
  const pops = !zones && sameCuts && !reroll.cuts && ob.pops === nb.pops ? old.pops : plan.pops;
  const overlays = !zones && sameCuts && !reroll.fx && ob.overlays === nb.overlays && pops === old.pops ? old.overlays : plan.overlays;
  return { ...plan, shots, pops, overlays };
}

/**
 * 改分段（新增、拖邊緣、刪除、改這段的設定）：存下分段，再照新的分段重排這一版的轉場、特效、跳出（鏡頭和切點不動）；一次復原
 */
export async function applyZones(change: () => void): Promise<void> {
  beginHistoryTransaction();
  let ok = false;
  try {
    change();
    const board = useAeBoardEdit.getState().board;
    if (board) await editBoard(board, {}, { zones: true });
    ok = true;
  } finally { endHistoryTransaction(ok); }
}

/** fresh = 設定變了（開關、風格）：整個照新的設定排，不沿用 */
export async function editBoard(next: AeBoard, reroll: BoardReroll = {}, { fresh = false, zones = false }: { fresh?: boolean; zones?: boolean } = {}): Promise<boolean> {
  if (!useAeBoardEdit.getState().prep) await ensurePrep();
  const prep = useAeBoardEdit.getState().prep;
  const take = useAutoEdit.getState().lastTake;
  if (!prep || !take || next.n !== prep.n) return false;
  // 每一版自己存，時間軸上改不到：那一版還在就直接換掉它的內容
  if (!canReplaceLast()) return false;
  try {
    const result = planBoard(prep, next, reroll);
    const cur = useAeBoardEdit.getState();
    if (!fresh && cur.plan && cur.board && cur.board.n === next.n) result.plan = stablePlan(cur.plan, result.plan, cur.board, next, reroll, zones);
    beginHistoryTransaction();
    let ok = false;
    try {
      const placed = placePlan(prep, result.plan, true);
      if ('error' in placed) throw new Error(placed.error);
      const song = useAutoEdit.getState().song;
      if (song) useAutoEdit.getState().set({ song: { ...song, board: result.board, plan: result.plan } });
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

/**
 * 列名的眼睛：只改顯示 / 隱藏，編排不動（隱藏的照樣排，只是不放進這一版，見 planHide）；一次復原。
 * 舊的編排裡沒有這一列的東西（關著的時候產生的）才照新的設定重排
 */
export async function setBoardVisible(change: () => void, hasBlocks: (plan: EditPlan) => boolean): Promise<void> {
  beginHistoryTransaction();
  let ok = false;
  try {
    change();
    await ensurePrep();
    const { prep, plan, board } = useAeBoardEdit.getState();
    if (prep && plan && board && hasBlocks(plan) && canReplaceLast()) {
      const placed = placePlan(prep, plan, true);
      if ('error' in placed) throw new Error(placed.error);
    } else if (board) await editBoard(board, {}, { fresh: true });
    ok = true;
  } catch (e) {
    toast($t('編排失敗：{0}', e instanceof Error ? e.message : e), 'error');
  } finally { endHistoryTransaction(ok); }
}
