import { create } from 'zustand';
import { $t } from '../i18n';
import { useStore } from '../store';
import type { EditPlan, OverlayFxEdit } from './autoEdit';
import { aeSong, allAeFootage, songKey, useAutoEdit, type AeBoard, type AeSong, type Footage, type AutoEditSettings } from './autoEditSettings';
import { analyzeSource, cachedPrep, canReplaceLast, currentZones, editZones, placePlan, planBoard, prepareAutoEdit, songSource, songZones, zoneBeat, type Prep } from './autoEditApply';
import type { MusicInfo } from './musicAnalysis';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { useBeatAnalysis } from './beatAnalysis';
import { toast } from '../ui/uiStore';
import { onTakeAnimEdit, onTakeFxEdit } from './itemSource';
import { POP_VARIANTS, type PlanPop } from './subjectPop';
import { COMBO_IDS } from './animCombos';
import { SPEED_VARIANTS } from './speedRamp';
import { beatVariantOf } from './beatRemap';
import { usePrefs } from '../prefs';
import { applyTemplate, blockLocked, mergeZone, rerollJointCard, rerollZone, zoneTemplate } from './aeBlocks';
import { shapeMusic } from './energyShape';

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
  select: (selection) => set({ selection }),
  setSnap: (snap) => set({ snap }),
}));


let preparing: Promise<void> | null = null;
export function refreshBoardView() {
  const s = useStore.getState(), st = useAutoEdit.getState();
  const song = aeSong(s, st), source = song && songSource(s, song);
  if (!song || !source) { useAeBoardEdit.setState({ view: null, board: null, plan: null, prep: null }); return; }
  const n = source.beats.length;
  const prep = cachedPrep();
  const valid = song.board?.n === n;
  const music = st.analysis?.key === `${song.mediaId}:${song.a}:${song.b - song.a}` ? st.analysis.info : prep?.music ?? null;
  const view = { n, song, music, media: allAeFootage(s, st) };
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
  if (state.song !== prev.song || state.analysis !== prev.analysis || state.segs !== prev.segs || state.pick !== prev.pick || state.mediaSets !== prev.mediaSets || state.defaultMediaSetId !== prev.defaultMediaSetId) refreshBoardView();
});
useStore.subscribe((state, prev) => {
  if (state.media !== prev.media) refreshBoardView();
});
// 節拍分析好了（剛開專案時 AI 節拍晚一點才載入，拍數會變）：存下來的編排拍數對上了就直接用
useBeatAnalysis.subscribe((state, prev) => { if (state.ver !== prev.ver) refreshBoardView(); });
refreshBoardView();

/**
 * 換歌 / 改歌的範圍：存下新的歌，正在編輯的那一版照新的範圍重排（不然那一版裡還是舊範圍的東西，
 * 時間軸上那一塊、展開出來的都是舊的長度）；一次復原。還沒有任何一版 = 只存歌
 */
export async function applyZones(change: () => void): Promise<void> {
  await editZoneCells(change, 'all');
}

export async function editZoneCells(change: () => void, row: string, affected?: { t0: number; t1: number }[], jointMask?: { cardId: string; slotIdx: number }): Promise<void> {
  beginHistoryTransaction();
  let ok = false;
  try {
    const priorPrep = useAeBoardEdit.getState().prep;
    const song = useAutoEdit.getState().song;
    const source = song && songSource(useStore.getState(), song);
    const ranges: [number, number][] | undefined = song && source && affected
      ? affected.map((zone) => [zoneBeat(zone.t0, source.beats, song.b), zoneBeat(zone.t1, source.beats, song.b)])
      : undefined;
    const card = jointMask && song?.jointCards?.find((item) => item.id === jointMask.cardId);
    const zone = card?.zoneId && currentZones().list.find((item) => item.id === card.zoneId);
    const maskAt = zone && source ? { beat: zoneBeat(zone.t0, source.beats, song!.b), slotIdx: jointMask!.slotIdx } : undefined;
    change();
    const editedSong = useAutoEdit.getState().song;
    const board = useAeBoardEdit.getState().board;
    const rendered = board && canReplaceLast()
      ? await editBoard(board, {}, { fresh: true, zones: true, affected: ranges, jointMask: maskAt, priorPrep })
      : true;
    if (!rendered && editedSong && editedSong !== song) {
      // Discard any partially replaced take, then commit only the card edit.
      endHistoryTransaction(false);
      beginHistoryTransaction();
      useAutoEdit.getState().set({ song: editedSong });
      ok = true;
      toast($t(row === 'joints' ? '段落進場設定已保留，但目前編排未更新' : '卡片設定已保留，但目前編排未更新'), 'error');
    } else ok = rendered;
  } finally { endHistoryTransaction(ok); }
}

/** Link another music segment to a block while preserving every other segment's plan. */
export function connectBoardZones(sourceId: string, targetId?: string): Promise<void> {
  const zones = currentZones().list;
  const selected = zones.find((zone) => zone.id === sourceId);
  if (!selected) return Promise.resolve();
  const rootId = selected.id;
  const index = zones.findIndex((zone) => zone.id === sourceId);
  const target = targetId ? zones.find((zone) => zone.id === targetId)
    : zones.slice(index + 1).find((zone) => (zone.groupId ?? zone.id) !== rootId);
  if (!target) return Promise.resolve();
  const targetRoot = target.groupId ?? target.id;
  const affected = zones.filter((zone) => (zone.groupId ?? zone.id) === targetRoot || selected.groupId && zone.id === sourceId);
  return editZoneCells(() => editZones((list) => mergeZone(list.map((zone) => zone.id === sourceId && zone.groupId
    ? { ...zone, groupId: undefined } : zone), sourceId, target.id)), 'all', affected);
}

export function detachBoardZone(id: string): Promise<void> {
  const zone = currentZones().list.find((item) => item.id === id);
  if (!zone?.groupId) return Promise.resolve();
  return editZoneCells(() => editZones((list) => list.map((item) => item.id === id
    ? { ...item, groupId: undefined, unlinked: undefined } : item)), 'all', [zone]);
}

/** Keep the current plan outside sections whose block settings were replaced. */
export function splicePlanSegments(previous: EditPlan, next: EditPlan, affected: [number, number][]): EditPlan {
  const touches = (item: { b0: number; b1: number }) => affected.some(([a, b]) => item.b0 < b - 1e-6 && item.b1 > a + 1e-6);
  const splice = <T extends { b0: number; b1: number }>(oldItems: T[], newItems: T[]) =>
    [...oldItems.filter((item) => !touches(item)), ...newItems.filter(touches)].sort((a, b) => a.b0 - b.b0);
  return { ...next, shots: splice(previous.shots, next.shots), overlays: splice(previous.overlays, next.overlays),
    pops: splice(previous.pops, next.pops) };
}

/** A mask replacement changes one subject slot; keep every other rendered choice in this take. */
export function replaceJointMaskPlan(previous: EditPlan, generated: EditPlan, prep: Prep, beat: number, slotIdx: number): EditPlan {
  const near = (p: PlanPop) => Math.abs(p.b1 - beat) < 1e-3;
  const fresh = generated.pops.find(near);
  if (!fresh) return previous;
  const old = previous.pops.find(near);
  const ids = [fresh.mediaId, ...(fresh.extraMediaIds ?? [])];
  if (old) {
    const priorIds = [old.mediaId, ...(old.extraMediaIds ?? [])];
    for (let i = 0; i < ids.length; i++)
      if (i !== slotIdx && priorIds[i] && prep.media.some((m) => m.id === priorIds[i])) ids[i] = priorIds[i];
  }
  const edit = old?.edit && (() => {
    let subject = 0;
    return { ...old.edit, slots: old.edit.slots.map((slot) => {
      if (slot.role !== 'subject' || slot.cutout?.mode === 'off') return slot;
      const i = subject++;
      if (i !== slotIdx) return slot;
      const media = prep.media.find((m) => m.id === ids[i]);
      if (!media) return slot;
      return { ...slot, mediaId: media.srcId ?? media.id, sourceTime: media.kind === 'video' ? media.from ?? 0 : 0,
        ...(slot.cutout ? { cutout: { ...slot.cutout, edit: fresh.cutoutEdits?.[i] ?? undefined } } : {}) };
    }) };
  })();
  const changed: PlanPop = { ...fresh, mediaId: ids[0], ...(ids.length > 1 ? { extraMediaIds: ids.slice(1) } : {}), ...(edit ? { edit } : {}) };
  return { ...previous, pops: [...previous.pops.filter((p) => !near(p)), changed].sort((a, b) => a.b0 - b.b0) };
}

export function keepPlanMedia(prep: Prep, oldPrep: Prep | null, plan: EditPlan): Prep {
  if (!oldPrep || oldPrep === prep) return prep;
  const used = new Set([
    ...plan.shots.map((shot) => shot.mediaId),
    ...plan.pops.flatMap((pop) => [pop.mediaId, ...(pop.extraMediaIds ?? []), pop.revealMediaId].filter((id): id is string => !!id)),
  ]);
  const known = new Set(prep.media.map((m) => m.id));
  const kept = oldPrep.media.filter((m) => used.has(m.id) && !known.has(m.id));
  if (!kept.length) return prep;
  const extra = new Map(prep.extra);
  for (const m of kept) if (oldPrep.extra.has(m.id)) extra.set(m.id, oldPrep.extra.get(m.id)!);
  const keptIds = new Set(kept.map((m) => m.id));
  return { ...prep, media: [...prep.media, ...kept], frames: [...prep.frames, ...oldPrep.frames.filter((m) => keptIds.has(m.id))], extra };
}

export function rerollSongJoints(song: AeSong, locks: readonly string[], popChoices: readonly string[], speedChoices: readonly string[], rng = Math.random): AeSong {
  if (locks.includes('all') || locks.includes('joints')) return song;
  const zoneLocked = (id: string | undefined) => !!id && !!song.zones?.find((z) => z.id === id && blockLocked(z, 'joints', [], locks));
  if (song.jointCards) return { ...song, jointCards: song.jointCards.map((card) => card.locked || zoneLocked(card.zoneId)
    ? card : rerollJointCard(card, popChoices, speedChoices, rng)) };
  if (!song.joints) return song;
  return { ...song, joints: Object.fromEntries(Object.entries(song.joints).map(([id, joint]) => {
    if (!joint.on || joint.locked || zoneLocked(id)) return [id, joint];
    const rolled = rerollJointCard({ id, ...joint }, popChoices, speedChoices, rng);
    return [id, { ...joint, pop: rolled.pop, speed: rolled.speed, seed: rolled.seed }];
  })) };
}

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
  if (styleChanged && stBefore.song) {
    const st = useAutoEdit.getState(), song = st.song!;
    const src = songSource(useStore.getState(), song);
    const music = st.analysis?.key === songKey(song) ? shapeMusic(st.analysis.info, st.shape) : null;
    const inferred = src && music ? songZones({ ...song, zones: undefined }, src.beats, music, st.params).list : [];
    const zones = song.zones?.map((z) => {
      const inferredZone = inferred.find((item) => z.t0 >= item.t0 - 1e-3 && z.t0 < item.t1 - 1e-3);
      const b = src ? zoneBeat(z.t0, src.beats, song.b) : 0;
      const kind = music?.sections.find((section) => section.b0 <= b && b < section.b1)?.kind;
      const next = applyTemplate(z, inferredZone ?? zoneTemplate(st, kind === 'drop' ? 2 : kind === 'intro' ? 0 : 1), song.board?.locks);
      if (!Object.values(z.tr.w).some((w) => w > 0)) next.tr = z.tr;
      if (!Object.values(z.speed.w).some((w) => w > 0)) next.speed = z.speed;
      else if (!st.speedOn && !blockLocked(z, 'speed', [], song.board?.locks)) next.speed = { ...next.speed, w: {}, rate: 0 };
      if (!z.fx.length) next.fx = z.fx;
      return next;
    });
    const jointCards = song.jointCards?.map((card) => {
      const zone = (zones ?? inferred).find((item) => item.id === card.zoneId);
      const speed = zone && Object.keys(zone.speed.w).find((id) => (zone.speed.w[id] ?? 0) > 0);
      if (card.locked || !zone || blockLocked(zone, 'joints', [], song.board?.locks) || !Object.values(card.speed).some((w) => w > 0)) return card;
      return !st.speedOn ? { ...card, speed: {} } : speed ? { ...card, speed: { [speed]: 1 } } : card;
    });
    st.set({ song: { ...song, ...(zones ? { zones } : {}), ...(jointCards ? { jointCards } : {}) } });
  }
  if ('segs' in p || 'pick' in p || 'analyze' in p || 'lead' in p || 'order' in p || 'mediaSets' in p || 'defaultMediaSetId' in p) settingsNeedsPrep = true;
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
export async function editBoard(next: AeBoard, reroll: BoardReroll = {}, { fresh = false, zones = false, affected, jointMask, priorPrep }: { fresh?: boolean; zones?: boolean; affected?: [number, number][]; jointMask?: { beat: number; slotIdx: number }; priorPrep?: Prep | null } = {}): Promise<boolean> {
  const oldPrep = priorPrep ?? useAeBoardEdit.getState().prep;
  const cached = cachedPrep();
  if (!cached || useAeBoardEdit.getState().prep !== cached) await ensurePrep();
  let prep = cachedPrep() ?? useAeBoardEdit.getState().prep;
  const take = useAutoEdit.getState().lastTake;
  if (!prep || !take || next.n !== prep.n) return false;
  // 每一版自己存，時間軸上改不到：那一版還在就直接換掉它的內容
  if (!canReplaceLast()) return false;
  try {
    const cur = useAeBoardEdit.getState();
    if (cur.board && rowLocked(next, 'shots') && JSON.stringify(cur.board.shots) !== JSON.stringify(next.shots)) return false;
    beginHistoryTransaction();
    let ok = false;
    try {
      const songBefore = useAutoEdit.getState().song;
      const rollRows: ('all' | 'cuts' | 'shots' | 'tr' | 'fx')[] = reroll.all ? ['all'] : [
        ...(reroll.cuts ? ['cuts' as const] : []),
        ...(reroll.shots ? ['shots' as const] : []),
        ...(reroll.tr ? ['tr' as const] : []),
        ...(reroll.fx ? ['fx' as const] : []),
      ];
      if (songBefore && rollRows.length) {
        let rolledSong = songBefore;
        if (songBefore.zones?.length) rolledSong = { ...rolledSong,
          zones: songBefore.zones.map((z) => rollRows.reduce((acc, row) => rerollZone(acc, row, next.locks), z)) };
        if (reroll.all) {
          const pops = [...POP_VARIANTS, ...COMBO_IDS, ...usePrefs.getState().animPresets.map((p) => `my:${p.id}`)];
          const speeds = [...SPEED_VARIANTS, ...useStore.getState().modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat' && !beatVariantOf(m.id)).map((m) => m.id)];
          rolledSong = rerollSongJoints(rolledSong, next.locks ?? [], pops, speeds);
        }
        useAutoEdit.getState().set({ song: rolledSong });
      }
      const previous = songBefore?.plan ?? cur.plan;
      if (jointMask && previous) prep = keepPlanMedia(prep, oldPrep, previous);
      const result = planBoard(prep, next, reroll);
      if (jointMask && previous) result.plan = replaceJointMaskPlan(previous, result.plan, prep, jointMask.beat, jointMask.slotIdx);
      else if (affected?.length && previous) result.plan = splicePlanSegments(previous, result.plan, affected);
      result.board.locks = next.locks;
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

/** Pinning the current shot changes only future rerolls; the rendered take stays as it is. */
export function setBoardShotPinned(b0: number, pinned: boolean): boolean {
  const { board, plan } = useAeBoardEdit.getState();
  const st = useAutoEdit.getState();
  const song = st.song;
  if (!board || !plan || !song || !canReplaceLast() || rowLocked(board, 'shots')) return false;
  const shot = plan.shots.find((s) => Math.abs(s.b0 - b0) < 1e-5);
  if (!shot || board.shots.some((s) => Math.abs(s.b0 - b0) < 1e-5) === pinned) return false;
  const shots = board.shots.filter((s) => Math.abs(s.b0 - b0) >= 1e-5);
  if (pinned) shots.push({ b0: shot.b0, mediaId: shot.mediaId, in: shot.in, ...(shot.focus ? { focus: shot.focus } : {}) });
  beginHistoryTransaction();
  try { st.set({ song: { ...song, board: { ...board, shots }, plan } }); }
  finally { endHistoryTransaction(true); }
  return true;
}

export function snapBeat(beat: number, n: number, snap: number, alt = false): number {
  const value = alt || !snap ? beat : Math.round(beat * snap) / snap;
  return Math.max(0.125, Math.min(n - 0.125, value));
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
  st.set({ song: { ...song, plan: { ...song.plan, pops: put(song.plan.pops) } } });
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
  const plan = { ...song.plan, overlays: song.plan.overlays.map((o) => (o.lane === target.lane && near(o.b0, target.b0) ? { ...o, edit: fxEdit } : o)) };
  st.set({ song: { ...song, plan } });
});
