import { useSession } from '../../sessionStore';
import { applyZones, cutsLocked, editBoard, moveBoardCut, rowLocked, selectionLocked, snapBeat, useAeBoardEdit, type BoardSelection } from '../../engine/aeBoardEdit';
import { currentZones, editZones, songSource, zoneBeat, zoneTime } from '../../engine/autoEditApply';
import type { PlanPop } from '../../engine/subjectPop';
import type { TrSpan } from '../../engine/autoEdit';
import { trWeight, useAutoEdit } from '../../engine/autoEditSettings';
import { blocksOf } from '../../engine/takes';
import { uid, useStore } from '../../store';
import { beatSeconds, beatTimelineTime, timelineTimeBeat } from './beatView';
import { overlaysForLane } from './trackLayout';
import { focusedTimeline } from '../tl/focus';
import { newSeed } from '../../engine/trigger';
import { splitTrSpan, splitZone } from '../../engine/aeBoardSplit';
import { useTakeScope } from '../takeScope';

export const aeBoardFocused = () => focusedTimeline() === 'ae-board' && !!useAeBoardEdit.getState().view;

type Item = { b0: number; b1: number; sel: NonNullable<BoardSelection> };

/** 跟選取的東西同一種的全部（照時間排）：Ctrl+← / → 在這裡面換 */
function sameKind(sel: NonNullable<BoardSelection>): Item[] {
  const { board, plan, view } = useAeBoardEdit.getState();
  if (!board || !plan) return [];
  const span = (kind: 'cut' | 'shot' | 'pop' | 'speed', l: { b0: number; b1: number }[]) =>
    l.map((x) => ({ b0: x.b0, b1: x.b1, sel: { kind, beats: [x.b0] } as NonNullable<BoardSelection> }));
  switch (sel.kind) {
    case 'cut': return board.cuts.map((c) => ({ b0: c.b, b1: c.b, sel: { kind: 'cut', beats: [c.b] } }));
    case 'tr': return trBlocks().map((t) => ({ b0: t.b0, b1: t.b1, sel: { kind: 'tr', beats: [t.b0] } as NonNullable<BoardSelection> }));
    case 'shot': return span('shot', plan.shots);
    case 'pop': return span('pop', plan.pops);
    case 'speed': return span('speed', plan.shots.filter((s) => s.speed));
    case 'overlay': return overlaysForLane(plan, sel.lane ?? -1).map((o) => ({ b0: o.b0, b1: o.b1, sel: { kind: 'overlay', beats: [o.b0], lane: sel.lane } }));
    case 'zone': {
      const src = view && songSource(useStore.getState(), view.song);
      if (!src) return [];
      return currentZones().list.map((z) => ({ b0: zoneBeat(z.t0, src.beats, useAeBoardEdit.getState().view?.song.b), b1: zoneBeat(z.t1, src.beats, useAeBoardEdit.getState().view?.song.b), sel: { kind: 'zone', id: z.id } as NonNullable<BoardSelection> }))
        .sort((a, b) => a.b0 - b.b0);
    }
    default: return [];
  }
}
const sameSel = (a: NonNullable<BoardSelection>, b: NonNullable<BoardSelection>) =>
  a.kind === b.kind && ('id' in a && 'id' in b ? a.id === b.id : 'beats' in a && 'beats' in b && a.beats[0] === b.beats[0]);

/** 正在編輯的那一版的 0 秒在主時間軸上的位置 */
function takeStart(): number {
  if (useTakeScope.getState().id) return 0;
  const take = useAutoEdit.getState().lastTake;
  const block = take ? blocksOf(useStore.getState().clips, take.id)[0] : undefined;
  return block ? block.start - block.in : 0;
}
const source = () => {
  const { view } = useAeBoardEdit.getState();
  return view ? songSource(useStore.getState(), view.song) : null;
};

/** 拍號 → 主時間軸的秒數 */
function beatTime(beat: number): number | null {
  const src = source();
  return src ? beatTimelineTime(src, beat, takeStart()) : null;
}

/** 播放頭在第幾拍（吸附） */
function playheadBeat(): number | null {
  const src = source(), { view, snap } = useAeBoardEdit.getState();
  return src && view ? snapBeat(timelineTimeBeat(src, useTakeScope.getState().id ? useTakeScope.getState().time : useSession.getState().time, takeStart()), view.n, snap || 8) : null;
}

/** 寫入這一層特效的範圍（undefined = 改回自動） */
export function setLaneSpans(rule: string, spans: [number, number][] | undefined, move?: { from: number; to: number }) {
  const { board } = useAeBoardEdit.getState();
  if (!board) return;
  const rest = (board.overlays ?? []).filter((o) => o.rule !== rule);
  // 改過內容的方塊：跟著拖到的位置（用開頭對應）；方塊不在了就丟掉
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const edits = (board.overlays?.find((o) => o.rule === rule)?.edits ?? [])
    .map((e) => (move && near(e.b0, move.from) ? { ...e, b0: move.to } : e))
    .filter((e) => spans?.some(([a]) => near(a, e.b0)));
  const overlays = spans ? [...rest, { rule, spans: [...spans].sort((a, z) => a[0] - z[0]), ...(edits.length ? { edits } : {}) }] : rest;
  void editBoard({ ...board, overlays: overlays.length ? overlays : undefined });
}

/** 拿掉這一塊在屬性面板改過的內容（照特效層的設定重新產生） */
export function clearOverlayEdit(rule: string, b0: number) {
  const { board } = useAeBoardEdit.getState();
  if (!board) return;
  void editBoard({ ...board, overlays: board.overlays?.map((o) => o.rule !== rule ? o
    : { ...o, edits: o.edits?.filter((e) => Math.abs(e.b0 - b0) >= 1e-6) }) });
}

/** 寫入跳出（undefined = 改回自動）；at = 新範圍的邊界加成切點（跳出要在切點上揭露） */
export function setBoardPops(pops: PlanPop[] | undefined, at: number[] = []) {
  const { board } = useAeBoardEdit.getState();
  if (!board) return;
  const cuts = [...board.cuts];
  for (const b of at) if (b > 0 && b < board.n && !cuts.some((c) => Math.abs(c.b - b) < 1e-6)) cuts.push({ b });
  void editBoard({ ...board, cuts: cuts.sort((a, z) => a.b - z.b), pops });
}

/** 寫入轉場區塊（空 = 都拿掉，照分段 / 風格） */
export function setTrSpans(spans: TrSpan[], preserveTransitions?: [number, number]) {
  const { board } = useAeBoardEdit.getState();
  if (!board || rowLocked(board, 'tr')) return;
  const sorted = [...spans].sort((a, z) => a.b0 - z.b0);
  void editBoard({ ...board, trSpans: sorted.length ? sorted : undefined }, {}, { preserveTransitions });
}

/** 新的轉場區塊：預設 = 風格有用到的轉場（權重 > 0）、每個切點都用 */
export function newTrSpan(b0: number, b1: number): TrSpan {
  const st = useAutoEdit.getState();
  const ids = useStore.getState().modules.filter((m) => m.kind === 'transition' && trWeight(st.trWeights, m.id) > 0).map((m) => m.id);
  return { b0, b1, ids, rate: 1 };
}

/** 轉場列上的一塊：auto = 沒有自己設定的地方，照分段 / 風格（虛線）；改了就變成自己的 */
export type TrBlock = TrSpan & { auto?: true };

/** 轉場列要畫的區塊：自己設的 + 空著的地方照分段切成「自動」的區塊（顯示分段 / 風格用哪些轉場、頻率） */
export function trBlocks(): TrBlock[] {
  const { board, view } = useAeBoardEdit.getState();
  const src = source();
  if (!board || !view) return [];
  const st = useAutoEdit.getState();
  const own = [...(board.trSpans ?? [])].sort((a, z) => a.b0 - z.b0);
  const style = useStore.getState().modules.filter((m) => m.kind === 'transition' && trWeight(st.trWeights, m.id) > 0).map((m) => m.id);
  const zones = src ? currentZones().list.map((z) => ({ b0: zoneBeat(z.t0, src.beats, useAeBoardEdit.getState().view?.song.b), b1: zoneBeat(z.t1, src.beats, useAeBoardEdit.getState().view?.song.b), z })) : [];
  // 切點：自己的區塊邊界 + 分段邊界
  const edges = [...new Set([0, board.n, ...own.flatMap((t) => [t.b0, t.b1]), ...zones.flatMap((z) => [z.b0, z.b1])])]
    .filter((b) => b >= 0 && b <= board.n).sort((a, z) => a - z);
  const out: TrBlock[] = [...own];
  for (let i = 1; i < edges.length; i++) {
    const b0 = edges[i - 1], b1 = edges[i];
    if (b1 - b0 < 0.125 || own.some((t) => b0 < t.b1 && t.b0 < b1)) continue;
    const zone = zones.find((z) => b0 >= z.b0 && b0 < z.b1)?.z;
    const ids = zone?.tr === undefined ? style : Array.isArray(zone.tr) ? zone.tr : zone.tr ? Object.keys(zone.tr.w).filter((id) => zone.tr && !Array.isArray(zone.tr) && zone.tr.w[id] > 0) : [];
    const rate = zone?.trRate ?? st.params.transitionRate;
    const last = out[out.length - 1];
    // 跟前一塊自動的設定一樣：併成一塊
    if (last?.auto && last.b1 === b0 && JSON.stringify(last.ids) === JSON.stringify(ids) && last.rate === rate) { last.b1 = b1; continue; }
    out.push({ b0, b1, ids, rate, auto: true });
  }
  return out.sort((a, z) => a.b0 - z.b0);
}

/** 改一塊轉場區塊：自動的那塊改了就變成自己的（其他自動的照舊） */
export function editTrBlock(block: TrBlock, patch: Partial<TrSpan>) {
  const { board } = useAeBoardEdit.getState();
  if (!board) return;
  const { auto: _a, ...base } = block;
  const own = board.trSpans ?? [];
  const next = { ...base, ...patch };
  setTrSpans(block.auto ? [...own, next] : own.map((t) => t.b0 === block.b0 && t.b1 === block.b1 ? next : t));
}

/** 覆蓋：清單裡跟 [a, z) 重疊的部分切掉（跟主時間軸的覆蓋一樣：蓋到中間 = 切成兩段，整個蓋住 = 拿掉） */
export function carve(list: [number, number][], a: number, z: number): [number, number][] {
  return list.flatMap(([s0, s1]): [number, number][] => s1 <= a || s0 >= z ? [[s0, s1]]
    : [...(s0 < a ? [[s0, a] as [number, number]] : []), ...(s1 > z ? [[z, s1] as [number, number]] : [])])
    .filter(([s0, s1]) => s1 - s0 >= 0.125);
}

/** 轉場區塊移到 / 改成 [b0, b1)：蓋到的其他區塊切掉（自動的那塊放下去 = 變成自己的） */
export function placeTrBlock(block: TrBlock, b0: number, b1: number) {
  const { board } = useAeBoardEdit.getState();
  if (!board) return;
  const { auto: _a, ...base } = block;
  const others = (board.trSpans ?? []).filter((t) => block.auto || t.b0 !== block.b0 || t.b1 !== block.b1);
  const kept = others.flatMap((t) => carve([[t.b0, t.b1]], b0, b1).map(([a, z]) => ({ ...t, b0: a, b1: z })));
  setTrSpans([...kept, { ...base, b0, b1 }]);
}

/** 這一塊裡某個轉場的權重（0 = 不用）：自己設的 > 風格的（風格沒用到的 = 1） */
export function trBlockWeight(block: TrSpan, id: string): number {
  if (!block.ids.includes(id)) return 0;
  if (block.w?.[id] !== undefined) return block.w[id];
  const w = trWeight(useAutoEdit.getState().trWeights, id);
  return w > 0 ? w : 1;
}

/** 改這一塊裡幾個轉場的權重（0 = 拿掉） */
export function setTrBlockWeights(block: TrBlock, ids: string[], v: number) {
  const on = new Set(block.ids), w = { ...(block.w ?? {}) };
  for (const id of ids) {
    if (v > 0) { on.add(id); w[id] = v; } else { on.delete(id); delete w[id]; }
  }
  editTrBlock(block, { ids: [...on], w: Object.keys(w).length ? w : undefined });
}

/** 重抽這一塊的轉場（換一個亂數；自動的那塊重抽 = 變成自己的） */
export const rerollTrBlock = (block: TrBlock) => editTrBlock(block, { seed: newSeed() });

/** 列的順序（Ctrl+↑ / ↓ 換列用） */
function rowKinds(): NonNullable<BoardSelection>[] {
  const lanes = useAutoEdit.getState().rules.map((_, lane) => ({ kind: 'overlay' as const, beats: [0], lane }));
  return [{ kind: 'zone', id: '' }, { kind: 'tr', beats: [0] }, { kind: 'cut', beats: [0] }, { kind: 'shot', beats: [0] }, { kind: 'pop', beats: [0] }, { kind: 'speed', beats: [0] }, ...lanes];
}
const sameRow = (a: NonNullable<BoardSelection>, b: NonNullable<BoardSelection>) =>
  a.kind === b.kind && (a.kind !== 'overlay' || ('lane' in a && 'lane' in b && a.lane === b.lane));

/** 刪掉選取的（切點、分段、跳出、特效方塊；鏡頭 = 改回自動） */
function deleteSelection(sel: NonNullable<BoardSelection>): boolean {
  const { board, plan, select } = useAeBoardEdit.getState();
  if (!board || !plan) return false;
  if (selectionLocked(board, sel)) return true;
  if (sel.kind === 'zone') { void applyZones(() => editZones((list) => list.filter((z) => z.id !== sel.id))); select(null); return true; }
  if (!('beats' in sel)) return false;
  if (sel.kind === 'cut') {
    void editBoard({ ...board, cuts: board.cuts.filter((c) => !sel.beats.includes(c.b)), shots: board.shots.filter((s) => !sel.beats.includes(s.b0)),
      tr: board.tr?.filter((t) => !sel.beats.includes(t.b)), speeds: board.speeds?.filter((s) => !sel.beats.includes(s.b0)) })
      .then((ok) => { if (ok) select(null); });
    return true;
  }
  if (sel.kind === 'shot') { void editBoard({ ...board, shots: board.shots.filter((s) => !sel.beats.includes(s.b0)) }); return true; }
  if (sel.kind === 'tr') { setTrSpans((board.trSpans ?? []).filter((t) => !sel.beats.includes(t.b0))); select(null); return true; }
  if (sel.kind === 'pop') { setBoardPops(plan.pops.filter((p) => !sel.beats.includes(p.b0))); select(null); return true; }
  if (sel.kind === 'speed') { void editBoard({ ...board, speeds: [...(board.speeds ?? []).filter((s) => !sel.beats.includes(s.b0)),
    ...sel.beats.map((b0) => ({ b0, variant: null }))] }); return true; }
  if (sel.kind === 'overlay') {
    const rule = useAutoEdit.getState().rules[sel.lane ?? -1];
    if (!rule) return false;
    setLaneSpans(rule.id, overlaysForLane(plan, sel.lane ?? -1).filter((o) => !sel.beats.includes(o.b0)).map((o): [number, number] => [o.b0, o.b1]));
    select(null);
    return true;
  }
  return false;
}

/** Alt+← / →：移動一格吸附單位（沒開吸附 = 1/8 拍） */
function nudgeSelection(sel: NonNullable<BoardSelection>, dir: -1 | 1): boolean {
  const { board, plan, snap, select } = useAeBoardEdit.getState();
  if (!board || !plan) return false;
  if (selectionLocked(board, sel)) return true;
  const step = dir / (snap || 8);
  if (sel.kind === 'zone') {
    const src = source();
    if (!src) return false;
    const z = currentZones().list.find((x) => x.id === sel.id);
    if (!z) return false;
    const b0 = zoneBeat(z.t0, src.beats, useAeBoardEdit.getState().view?.song.b) + step, b1 = zoneBeat(z.t1, src.beats, useAeBoardEdit.getState().view?.song.b) + step;
    if (b0 < 0 || b1 > board.n) return true;
    const end = useAeBoardEdit.getState().view!.song.b;
    void applyZones(() => editZones((list) => list.map((x) => x.id === z.id ? { ...x, t0: zoneTime(b0, src.beats, end), t1: zoneTime(b1, src.beats, end) } : x)));
    return true;
  }
  if (!('beats' in sel) || sel.beats.length !== 1) return false;
  const b = sel.beats[0];
  if (sel.kind === 'cut') {
    const next = moveBoardCut(board, b, b + step);
    if (next) void editBoard(next).then((ok) => { if (ok) select({ kind: 'cut', beats: [b + step] }); });
    return true;
  }
  if (sel.kind === 'pop') {
    const i = plan.pops.findIndex((p) => p.b0 === b), p = plan.pops[i];
    if (!p || p.b0 + step < (plan.pops[i - 1]?.b1 ?? 0) || p.b1 + step > (plan.pops[i + 1]?.b0 ?? board.n)) return true;
    setBoardPops(plan.pops.map((x) => x === p ? { ...x, b0: x.b0 + step, b1: x.b1 + step } : x), [p.b0 + step, p.b1 + step]);
    select({ kind: 'pop', beats: [b + step] });
    return true;
  }
  if (sel.kind === 'tr') {
    const list = board.trSpans ?? [], i = list.findIndex((t) => t.b0 === b), t = list[i];
    if (!t || t.b0 + step < (list[i - 1]?.b1 ?? 0) || t.b1 + step > (list[i + 1]?.b0 ?? board.n)) return true;
    setTrSpans(list.map((x) => x === t ? { ...x, b0: x.b0 + step, b1: x.b1 + step } : x));
    select({ kind: 'tr', beats: [b + step] });
    return true;
  }
  if (sel.kind === 'overlay') {
    const rule = useAutoEdit.getState().rules[sel.lane ?? -1];
    const list = overlaysForLane(plan, sel.lane ?? -1), i = list.findIndex((o) => o.b0 === b), o = list[i];
    if (!rule || !o || o.b0 + step < (list[i - 1]?.b1 ?? 0) || o.b1 + step > (list[i + 1]?.b0 ?? board.n)) return true;
    setLaneSpans(rule.id, list.map((x): [number, number] => x === o ? [x.b0 + step, x.b1 + step] : [x.b0, x.b1]));
    select({ kind: 'overlay', beats: [b + step], lane: sel.lane });
    return true;
  }
  return false;
}

/** Q / W：選取的特效方塊頭 / 尾修到播放頭 */
function trimSelection(sel: NonNullable<BoardSelection>, edge: 'start' | 'end'): boolean {
  const { plan, board } = useAeBoardEdit.getState();
  if (selectionLocked(board, sel)) return true;
  if (board && sel.kind === 'tr' && sel.beats.length === 1) {
    const t = board.trSpans?.find((x) => x.b0 === sel.beats[0]), at = playheadBeat();
    if (!t || at === null || (edge === 'start' ? at >= t.b1 : at <= t.b0)) return true;
    setTrSpans((board.trSpans ?? []).map((x) => x === t ? (edge === 'start' ? { ...x, b0: at } : { ...x, b1: at }) : x));
    if (edge === 'start') useAeBoardEdit.getState().select({ kind: 'tr', beats: [at] });
    return true;
  }
  if (!plan || sel.kind !== 'overlay' || sel.beats.length !== 1) return false;
  const rule = useAutoEdit.getState().rules[sel.lane ?? -1], at = playheadBeat();
  const list = overlaysForLane(plan, sel.lane ?? -1), o = list.find((x) => x.b0 === sel.beats[0]);
  if (!rule || !o || at === null) return false;
  if (edge === 'start' ? at >= o.b1 : at <= o.b0) return true;
  setLaneSpans(rule.id, list.map((x): [number, number] => x === o ? (edge === 'start' ? [at, x.b1] : [x.b0, at]) : [x.b0, x.b1]));
  if (edge === 'start') useAeBoardEdit.getState().select({ kind: 'overlay', beats: [at], lane: sel.lane });
  return true;
}

/** 跟主時間軸一樣的快捷鍵（作用在編排選取的東西上） */
function navKey(e: KeyboardEvent, mod: boolean): boolean {
  const { selection, select, board } = useAeBoardEdit.getState();
  const k = e.key.toLowerCase();
  if (e.key === 'Escape' && selection) { select(null); return true; }
  // S / Ctrl+B：在播放頭切一刀（加一個指定的切點）
  if (board && !e.altKey && !e.shiftKey && ((mod && k === 'b') || (!mod && k === 's'))) {
    const b = playheadBeat();
    if (selection?.kind === 'zone' || selection?.kind === 'column') {
      const src = source(), zone = currentZones().list.find((z) => z.id === ('zoneId' in selection ? selection.zoneId : selection.id));
      if (b !== null && src && zone) {
        const b0 = zoneBeat(zone.t0, src.beats, useAeBoardEdit.getState().view?.song.b);
        const b1 = zoneBeat(zone.t1, src.beats, useAeBoardEdit.getState().view?.song.b);
        if (b > b0 + 1e-6 && b < b1 - 1e-6) {
          const id = uid(), t = zoneTime(b, src.beats, useAeBoardEdit.getState().view!.song.b);
          void applyZones(() => editZones((list) => list.flatMap((z) => z.id === zone.id
            ? splitZone(z, t, id, uid) : [z])), [b0, b1])
            .then(() => select({ kind: 'column', zoneId: id }));
        }
      }
      return true;
    }
    if (selection?.kind === 'tr') {
      const block = trBlocks().find((t) => t.b0 === selection.beats[0]);
      if (!rowLocked(board, 'tr') && b !== null && block && b > block.b0 + 1e-6 && b < block.b1 - 1e-6) {
        const { auto: _auto, ...span } = block;
        setTrSpans([...(board.trSpans ?? []).filter((t) => t.b0 !== block.b0 || t.b1 !== block.b1),
          ...splitTrSpan(span, b)], [block.b0, block.b1]);
        select({ kind: 'tr', beats: [b] });
      }
      return true;
    }
    if (cutsLocked(board)) return true;
    if (b !== null && !board.cuts.some((c) => Math.abs(c.b - b) < 0.125))
      void editBoard({ ...board, cuts: [...board.cuts, { b, pin: true as const }].sort((x, z) => x.b - z.b) }).then((ok) => { if (ok) select({ kind: 'cut', beats: [b] }); });
    return true;
  }
  if (!selection || selection.kind === 'track') return false;
  if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) return deleteSelection(selection);
  if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return nudgeSelection(selection, e.key === 'ArrowLeft' ? -1 : 1);
  if (!mod && !e.altKey && (k === 'q' || k === 'w')) return trimSelection(selection, k === 'q' ? 'start' : 'end');
  // Ctrl+↑ / ↓：換到上 / 下一列，挑最靠近的那一個
  if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    const rows = rowKinds(), cur = rows.findIndex((r) => sameRow(r, selection));
    const here = sameKind(selection).find((x) => sameSel(x.sel, selection));
    for (let r = cur + (e.key === 'ArrowUp' ? -1 : 1); r >= 0 && r < rows.length; r += e.key === 'ArrowUp' ? -1 : 1) {
      const list = sameKind(rows[r]);
      if (!list.length) continue;
      const at = here?.b0 ?? 0;
      const pick = list.find((x) => x.b0 <= at && at < Math.max(x.b1, x.b0 + 1e-6)) ??
        [...list].sort((a, z) => Math.abs(a.b0 - at) - Math.abs(z.b0 - at))[0];
      select(pick.sel);
      useAeBoardEdit.setState((s) => ({ reveal: { beat: pick.b0, n: (s.reveal?.n ?? 0) + 1 } }));
      return true;
    }
    return true;
  }
  if (e.altKey || e.shiftKey) return false;
  const list = sameKind(selection);
  const i = list.findIndex((x) => sameSel(x.sel, selection));
  const go = (it: Item | undefined, edge: 'b0' | 'b1' = 'b0') => {
    if (!it) return;
    if (mod) { select(it.sel); useAeBoardEdit.setState((s) => ({ reveal: { beat: it.b0, n: (s.reveal?.n ?? 0) + 1 } })); }
    const t = beatTime(it[edge]);
    if (t !== null) (useTakeScope.getState().id ? useTakeScope.getState().setTime(t) : useSession.getState().setTime(t));
  };
  if (!mod && (e.key === 'Home' || e.key === 'End')) { if (i < 0) return false; go(list[i], e.key === 'Home' ? 'b0' : 'b1'); return true; }
  if (mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    go(list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + (e.key === 'ArrowLeft' ? -1 : 1)))]);
    return true;
  }
  if (mod && (e.key === 'Home' || e.key === 'End')) { go(e.key === 'Home' ? list[0] : list[list.length - 1]); return true; }
  return false;
}

export function boardKey(e: KeyboardEvent): boolean {
  if (!aeBoardFocused()) return false;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  // \ = 符合視窗（編排自己的，不是主時間軸）
  if (e.key === '\\' && !mod && !e.altKey) { e.preventDefault(); window.dispatchEvent(new Event('ae-board-fit')); return true; }
  if (navKey(e, mod)) { e.preventDefault(); return true; }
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
    if (cutsLocked(board)) return true;
    void editBoard({ ...board,
      cuts: board.cuts.filter((c) => !selection.beats.includes(c.b)),
      shots: board.shots.filter((shot) => !selection.beats.includes(shot.b0)),
      tr: board.tr?.filter((t) => !selection.beats.includes(t.b)),
      speeds: board.speeds?.filter((s) => !selection.beats.includes(s.b0)),
    }).then((ok) => { if (ok) select(null); });
  }
  return true;
}
