import { useSession } from '../sessionStore';
import { create } from 'zustand';
import { $t } from '../i18n';
import { useStore } from '../store';
import type { EditPlan, OverlayFxEdit } from './autoEdit';
import { aeFootage, aeSong, useAutoEdit, type AeBoard, type AeSong, type Footage, type AutoEditSettings } from './autoEditSettings';
import { analyzeSource, cachedPrep, canReplaceLast, placePlan, planBoard, prepareAutoEdit, songSource, zoneBeat, type Prep } from './autoEditApply';
import type { MusicInfo } from './musicAnalysis';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { useBeatAnalysis } from './beatAnalysis';
import { toast } from '../ui/uiStore';
import { onTakeAnimEdit, onTakeFxEdit } from './itemSource';
import type { PlanPop } from './subjectPop';
import { preserveOverlayLanes, preserveTransitions as keepSplitTransitions } from './aeBoardSplit';
import { applyTemplate, zoneTemplate } from './aeBlocks';

export type BoardSelection =
  | { kind: 'cut' | 'shot' | 'pop' | 'speed' | 'overlay' | 'tr'; beats: number[]; lane?: number }
  | { kind: 'zone' | 'track'; id: string }
  | { kind: 'cell'; zoneId: string; row: string }
  | { kind: 'column' | 'joint'; zoneId: string }
  | null;
export type BoardReroll = { cuts?: boolean; shots?: boolean; tr?: boolean; fx?: boolean; all?: boolean };
export function rowLocked(board: AeBoard | null, row: string): boolean {
  return !!board?.locks?.includes(row);
}
export function cutsLocked(board: AeBoard | null): boolean {
  return !!board?.locks?.some((id) => ['cuts', 'shots', 'tr', 'pops', 'speed'].includes(id));
}
export function selectionLocked(board: AeBoard | null, selection: BoardSelection): boolean {
  if (!selection) return false;
  if (selection.kind === 'cut') return cutsLocked(board);
  if (selection.kind === 'overlay') return rowLocked(board, useAutoEdit.getState().rules[selection.lane ?? -1]?.id ?? '');
  return rowLocked(board, selection.kind);
}
export function toggleBoardLock(row: string): void {
  const { board } = useAeBoardEdit.getState();
  const song = useAutoEdit.getState().song;
  if (!board || !song) return;
  const locks = rowLocked(board, row) ? (board.locks ?? []).filter((id) => id !== row) : [...(board.locks ?? []), row];
  beginHistoryTransaction();
  try { useAutoEdit.getState().set({ song: { ...song, board: { ...board, locks: locks.length ? locks : undefined } } }); }
  finally { endHistoryTransaction(true); }
}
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
    if (selection && useSession.getState().selection) useSession.setState({ selection: null, selected: [] });
  },
  setSnap: (snap) => set({ snap }),
}));
useSession.subscribe((s, p) => {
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
  const changedPin = (items: AeBoard['tr'] | AeBoard['speeds'], b: number, key: 'b' | 'b0') =>
    JSON.stringify(items?.find((x) => Math.abs((key === 'b' ? 'b' in x ? x.b : x.b0 : 'b0' in x ? x.b0 : x.b) - b) < 1e-6) ?? null);
  const shots = reroll.shots ? plan.shots : plan.shots.map((s) => {
    const o = olds.get(key(s));
    if (!o) return s;
    const trChanged = trIn(s.b0) || changedPin(ob.tr, s.b0, 'b') !== changedPin(nb.tr, s.b0, 'b');
    const speedChanged = changedPin(ob.speeds, s.b0, 'b0') !== changedPin(nb.speeds, s.b0, 'b0');
    if (speedChanged) return { ...o, speed: s.speed, transition: trChanged ? s.transition : o.transition };
    if (pin(ob, s.b0) !== pin(nb, s.b0)) return { ...s, transition: trChanged ? s.transition : o.transition };
    if (trChanged) return { ...o, transition: s.transition };
    // 分段改了：鏡頭照舊，轉場照分段的新設定
    return reroll.tr || zones ? { ...o, transition: s.transition } : o;
  });
  const sameCuts = (ob.cuts ?? []).length === nb.cuts.length && (ob.cuts ?? []).every((c, i) => Math.abs(c.b - nb.cuts[i].b) < 1e-6);
  const pops = !zones && sameCuts && !reroll.cuts && ob.pops === nb.pops ? old.pops : plan.pops;
  const overlays = !zones && sameCuts && !reroll.fx && ob.overlays === nb.overlays && pops === old.pops ? old.overlays : plan.overlays;
  return { ...plan, shots, pops, overlays };
}

/**
 * 改分段（新增、拖邊緣、刪除、改這段的設定）：存下分段，再照新的分段重排這一版的轉場、特效、跳出（鏡頭和切點不動）；一次復原
 */
export async function applyZones(change: () => void, preserveTransitions?: [number, number]): Promise<void> {
  beginHistoryTransaction();
  let ok = false;
  try {
    change();
    const board = useAeBoardEdit.getState().board;
    if (board) await editBoard(board, {}, { zones: true, preserveTransitions });
    ok = true;
  } finally { endHistoryTransaction(ok); }
}

/** Replan after a table cell changes. The zone's own seeds keep neighboring
 * cells stable; a cut change permits rebuilding cut positions. */
export async function editZoneCells(change: () => void, row: string): Promise<void> {
  beginHistoryTransaction();
  let ok = false;
  try {
    change();
    const board = useAeBoardEdit.getState().board;
    if (board) ok = await editBoard(board, row === 'cuts' ? { cuts: true } : {}, { fresh: true, zones: true });
    else ok = true;
  } finally { endHistoryTransaction(ok); }
}

/**
 * 換歌 / 改歌的範圍：存下新的歌，正在編輯的那一版照新的範圍重排（不然那一版裡還是舊範圍的東西，
 * 時間軸上那一塊、展開出來的都是舊的長度）；一次復原。還沒有任何一版 = 只存歌
 */
export async function applySong(song: AeSong): Promise<void> {
  beginHistoryTransaction();
  let ok = false;
  try {
    useAutoEdit.getState().set({ song });
    if (canReplaceLast()) {
      await ensurePrep();
      const board = useAeBoardEdit.getState().board;
      if (board) await editBoard(board, {}, { fresh: true });
    }
    ok = true;
  } finally { endHistoryTransaction(ok); }
}

let settingsTimer: ReturnType<typeof setTimeout> | null = null;
let settingsRunning = false;
let settingsMode: 'fresh' | 'tr' | 'fx' = 'tr';
let settingsNeedsPrep = false;
let settingsPending = false;
let settingsWaiters: (() => void)[] = [];
/** 這一輪合併的設定變更開了復原交易（重排中又改設定不再開一層，結束時只關一次） */
let settingsTx = false;

/** 快速連續改設定合併成一次編排與復原。準備素材完成後才用最新設定重排。 */
export function applySettings(p: Partial<AutoEditSettings> = {}, mode?: 'fresh' | 'tr' | 'fx') {
  if (!settingsTx) { beginHistoryTransaction(); settingsTx = true; }
  settingsPending = true;
  if (p.rules) {
    const old = useAutoEdit.getState().rules, locks = new Set(useAeBoardEdit.getState().board?.locks ?? []);
    if (old.some((rule) => locks.has(rule.id))) {
      const rules = p.rules.filter((rule) => !locks.has(rule.id));
      old.forEach((rule, i) => { if (locks.has(rule.id)) rules.splice(Math.min(i, rules.length), 0, rule); });
      p = { ...p, rules };
    }
  }
  const stBefore = useAutoEdit.getState();
  const styleChanged = p.recipe && p.recipe !== stBefore.recipe && p.recipe !== 'custom';
  stBefore.set(p);
  if (styleChanged && stBefore.song?.zones) {
    const st = useAutoEdit.getState(), song = st.song!;
    const src = songSource(useStore.getState(), song), sections = st.analysis?.info.sections ?? [];
    st.set({ song: { ...song, zones: song.zones!.map((z) => {
      const b = src ? zoneBeat(z.t0, src.beats, song.b) : 0;
      const kind = sections.find((section) => section.b0 <= b && b < section.b1)?.kind;
      return applyTemplate(z, zoneTemplate(st, kind === 'drop' ? 2 : kind === 'intro' ? 0 : 1), song.board?.locks);
    }) } });
  }
  if ('segs' in p || 'pick' in p || 'analyze' in p || 'lead' in p || 'order' in p) settingsNeedsPrep = true;
  const kind = mode ?? (Object.keys(p).every((k) => k === 'trWeights') ? 'tr' : Object.keys(p).every((k) => k === 'rules') ? 'fx' : 'fresh');
  if (kind === 'fresh' || settingsMode === 'fresh') settingsMode = 'fresh';
  else if (kind === 'fx' || settingsMode === 'fx') settingsMode = 'fx';
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => void flushSettings(), 200);
  return new Promise<void>((resolve) => { settingsWaiters.push(resolve); });
}

async function flushSettings() {
  settingsTimer = null;
  if (settingsRunning || !settingsPending) return;
  settingsRunning = true;
  try {
    do {
      settingsPending = false;
      const prep = settingsNeedsPrep, mode = settingsMode;
      settingsNeedsPrep = false; settingsMode = 'tr';
      if (canReplaceLast()) {
        if (prep) await ensurePrep();
        const board = useAeBoardEdit.getState().board;
        if (board) await editBoard(board, mode === 'tr' ? { tr: true } : mode === 'fx' ? { fx: true } : {}, { fresh: mode === 'fresh' });
      }
    } while (settingsPending);
  } finally {
    settingsRunning = false;
    if (settingsTx) { settingsTx = false; endHistoryTransaction(true); }
    const waiters = settingsWaiters;
    settingsWaiters = [];
    waiters.forEach((resolve) => resolve());
  }
}

/** fresh = 設定變了（開關、風格）：整個照新的設定排，不沿用 */
export async function editBoard(next: AeBoard, reroll: BoardReroll = {}, { fresh = false, zones = false, preserveTransitions }: { fresh?: boolean; zones?: boolean; preserveTransitions?: [number, number] } = {}): Promise<boolean> {
  if (!useAeBoardEdit.getState().prep) await ensurePrep();
  const prep = useAeBoardEdit.getState().prep;
  const take = useAutoEdit.getState().lastTake;
  if (!prep || !take || next.n !== prep.n) return false;
  // 每一版自己存，時間軸上改不到：那一版還在就直接換掉它的內容
  if (!canReplaceLast()) return false;
  try {
    const cur = useAeBoardEdit.getState();
    if (cur.board && cur.board.n === next.n) {
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      if ((cutsLocked(next) && !same(cur.board.cuts, next.cuts)) ||
        (rowLocked(next, 'shots') && !same(cur.board.shots, next.shots)) ||
        (rowLocked(next, 'tr') && (!same(cur.board.trSpans, next.trSpans) || !same(cur.board.tr, next.tr))) ||
        (rowLocked(next, 'pops') && !same(cur.board.pops, next.pops)) ||
        (rowLocked(next, 'speed') && !same(cur.board.speeds, next.speeds)) ||
        (next.locks ?? []).some((rule) => !['cuts', 'shots', 'tr', 'pops', 'speed'].includes(rule) &&
          !same(cur.board!.overlays?.find((o) => o.rule === rule), next.overlays?.find((o) => o.rule === rule)))) return false;
    }
    const locks = new Set(next.locks ?? []);
    const keepCuts = cutsLocked(next);
    const all = !!reroll.all;
    const flags: BoardReroll = { cuts: (all || reroll.cuts) && !keepCuts, shots: (all || reroll.shots) && !locks.has('shots'),
      tr: (all || reroll.tr) && !locks.has('tr'), fx: all || reroll.fx };
    const base = all ? { ...next,
      cuts: keepCuts ? next.cuts ?? [] : (next.cuts ?? []).map(({ b }) => ({ b })),
      shots: locks.has('shots') ? next.shots : [],
      pops: locks.has('pops') ? next.pops : undefined,
      overlays: next.overlays?.filter((o) => locks.has(o.rule)),
      trSpans: locks.has('tr') ? next.trSpans : undefined,
      tr: locks.has('tr') ? next.tr : undefined,
      speeds: locks.has('speed') ? next.speeds : undefined } : next;
    // 鏡頭鎖住：每個鏡頭都當成指定的排（素材、起點不變），轉場、變速照新的鏡頭重算
    const source = locks.has('shots') && cur.plan && cur.board?.n === next.n
      ? { ...base, shots: cur.plan.shots.map((s) => ({ b0: s.b0, mediaId: s.mediaId, in: s.in, ...(cur.board?.shots.find((p) => p.b0 === s.b0)?.focus ? { focus: cur.board.shots.find((p) => p.b0 === s.b0)!.focus } : {}) })) } : base;
    const result = planBoard(prep, source, flags);
    if (!fresh && !all && cur.plan && cur.board && cur.board.n === next.n) result.plan = stablePlan(cur.plan, result.plan, cur.board, source, flags, zones);
    if (cur.plan && cur.board && cur.board.n === next.n) {
      const old = cur.plan;
      const oldShots = new Map(old.shots.map((s) => [s.b0, s]));
      result.plan = { ...result.plan,
        shots: result.plan.shots.map((shot) => {
          const prior = oldShots.get(shot.b0);
          return !prior ? shot : locks.has('shots') ? { ...prior,
            ...(locks.has('tr') ? {} : { transition: shot.transition }),
            ...(locks.has('speed') ? {} : { speed: shot.speed }) } : { ...shot,
            ...(locks.has('tr') ? { transition: prior.transition } : {}),
            ...(locks.has('speed') ? { speed: prior.speed } : {}) };
        }),
        pops: locks.has('pops') ? old.pops : result.plan.pops,
      };
      if (locks.size) result.plan = preserveOverlayLanes(old, result.plan, useAutoEdit.getState().rules, [...locks]);
      if (preserveTransitions) result.plan = keepSplitTransitions(old, result.plan, preserveTransitions);
      if (keepCuts) result.board.cuts = cur.board.cuts ?? result.board.cuts;
      if (locks.has('shots')) result.board.shots = cur.board.shots;
      if (locks.has('tr')) { result.board.trSpans = cur.board.trSpans; result.board.tr = cur.board.tr; }
      if (locks.has('speed')) result.board.speeds = cur.board.speeds;
      if (locks.has('pops')) result.board.pops = cur.board.pops;
      if (locks.size) result.board.overlays = [
        ...(result.board.overlays ?? []).filter((o) => !locks.has(o.rule)),
        ...(cur.board.overlays ?? []).filter((o) => locks.has(o.rule)),
      ];
    }
    result.board.locks = next.locks;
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
    tr: board.tr?.map((t) => t.b === from ? { ...t, b: to } : t),
    speeds: board.speeds?.map((s) => s.b0 === from ? { ...s, b0: to } : s),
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

/**
 * 屬性面板改了正在編輯的那一版裡的動畫：寫進對應那塊的 PlanPop.edit（跟其他列一樣，改過 = 指定）。
 * 不重排（畫面已經直接改了那一版），下次重排照改過的內容放
 */
onTakeAnimEdit((take, anim) => {
  const st = useAutoEdit.getState(), song = st.song;
  if (st.lastTake?.id !== take.id || !song?.board || !song.plan) return;
  const src = songSource(useStore.getState(), song);
  if (!src) return;
  const at = (p: PlanPop) => Math.abs(src.time(p.b0) - anim.start) < 1e-3;
  const pop = song.plan.pops.find(at);
  if (!pop) return;
  const { id: _i, start: _s, duration: _d, trackId: _t, group: _g, take: _k, beatTimes: _b, ...edit } = anim;
  const put = (list: PlanPop[]) => list.map((p) => (at(p) ? { ...p, edit } : p));
  st.set({ song: { ...song, board: { ...song.board, pops: put(song.board.pops ?? song.plan.pops) }, plan: { ...song.plan, pops: put(song.plan.pops) } } });
});

/** 屬性面板打開的特效方塊對到編排的哪一塊（特效 id → 特效層、開頭拍號）；屬性面板打開時記下 */
export const fxTargets = new Map<string, { lane: number; b0: number }>();

/**
 * 屬性面板改了正在編輯的那一版裡的特效：寫進那一層的 edits（跟其他列一樣，改過 = 指定；
 * 那一層還是自動的就先把現在的範圍固定下來）。不重排，下次重排照改過的內容放
 */
onTakeFxEdit((take, fx) => {
  const st = useAutoEdit.getState(), song = st.song;
  const target = fxTargets.get(fx.id);
  const rule = target && st.rules[target.lane];
  if (st.lastTake?.id !== take.id || !song?.board || !song.plan || !target || !rule) return;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const { id: _i, start: _s, duration: _d, trackId: _t, take: _k, group: _g, locked: _l, link: _n, ...edit } = fx as typeof fx & { group?: string; locked?: boolean; link?: string };
  const fxEdit = edit as OverlayFxEdit;
  const lane = song.plan.overlays.filter((o) => o.lane === target.lane);
  const old = song.board.overlays?.find((o) => o.rule === rule.id);
  const spans = old?.spans ?? lane.map((o): [number, number] => [o.b0, o.b1]);
  const edits = [...(old?.edits ?? []).filter((e) => !near(e.b0, target.b0)), { b0: target.b0, fx: fxEdit }];
  const overlays = [...(song.board.overlays ?? []).filter((o) => o.rule !== rule.id), { rule: rule.id, spans, edits }];
  const plan = { ...song.plan, overlays: song.plan.overlays.map((o) => (o.lane === target.lane && near(o.b0, target.b0) ? { ...o, edit: fxEdit } : o)) };
  st.set({ song: { ...song, board: { ...song.board, overlays }, plan } });
});
