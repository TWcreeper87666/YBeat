/** Replace auto-edit footage while keeping a clip's timeline placement. */
import { makeClip, uid, useStore, type Clip } from '../store';
import { aeFootage, useAutoEdit, type Footage } from './autoEditSettings';
import { sourceRange } from './jobNeed';
import { sampledNow } from './mediaSampler';
import { bestIn } from './mediaAnalysis';
import { cropClip, cropWindow, DEFAULT_TRANSFORM } from './transform';
import { DEFAULT_MASK } from './mask';
import { CLIP_MASK_ID, FOLLOW_PUSH_ID } from '../modules/extra';
import { musicSource, takeSig } from './autoEditApply';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import type { PlanShot } from './autoEdit';

/** Pick replacement footage for one board shot. The UI supplies the plan and commits the returned pin. */
export function pickBoardShot(
  shots: PlanShot[], index: number, feet: Footage[], seconds: number,
  direction: Record<string, { weight: number }> | null, random: () => number = Math.random,
): { mediaId: string; in: number } | null {
  const shot = shots[index];
  if (!shot) return null;
  const blocked = new Set([shots[index - 1]?.mediaId, shot.mediaId, shots[index + 1]?.mediaId]);
  const options = feet.filter((m) => !blocked.has(m.id) && direction?.[m.id]?.weight !== 0 &&
    (m.kind === 'image' || m.duration + 1e-6 >= seconds));
  if (!options.length) return null;
  const elsewhere = new Set(shots.filter((_, i) => i !== index).map((s) => s.mediaId));
  const fresh = options.filter((m) => !elsewhere.has(m.id));
  const pool = fresh.length ? fresh : options;
  const chosen = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  const room = Math.max(0, chosen.duration - seconds);
  return { mediaId: chosen.id, in: chosen.kind === 'video' ? random() * room : 0 };
}

/** The virtual footage containing most of the clip's source span. */
function footageOf(c: Clip, feet: Footage[], s: ReturnType<typeof useStore.getState>): Footage | undefined {
  const m = s.media.find((x) => x.id === c.mediaId && (x.kind === 'video' || x.kind === 'image'));
  if (!m) return undefined;
  if (useAutoEdit.getState().pick !== 'list') return feet.find((x) => x.id === m.id);
  const range = m.kind === 'video' ? sourceRange(c, m, new Map(s.modules.map((x) => [x.id, x]))) : null;
  let best: Footage | undefined;
  let overlap = 0;
  for (const x of feet) {
    if ((x.srcId ?? x.id) !== m.id) continue;
    const amount = range ? Math.min((x.from ?? 0) + x.duration, range.to) - Math.max(x.from ?? 0, range.from) : 1;
    if (amount > overlap) { overlap = amount; best = x; }
  }
  return best;
}

function needed(c: Clip): number {
  return c.remap.moduleId === 'remap-curve' && c.remap.keys?.length
    ? Math.max(0, ...c.remap.keys.map((k) => k.v)) : c.duration * (c.rate ?? 1);
}

export function swapClips(ids: string[]): number {
  const s = useStore.getState();
  const settings = useAutoEdit.getState();
  const feet = aeFootage(s, settings);
  const byId = new Map(s.clips.map((c) => [c.id, c]));
  const replacements = new Map<string, Clip>();
  const used = new Set<string>();
  for (const id of new Set(ids)) {
    const c = byId.get(id);
    if (!c || c.locked || s.tracks.video[c.track]?.locked || !footageOf(c, feet, s)) continue;
    const current = footageOf(c, feet, s);
    const onTrack = s.clips.filter((x) => x.track === c.track && x.id !== c.id);
    const prev = onTrack.filter((x) => x.start + x.duration <= c.start + 1e-6).sort((a, b) => b.start + b.duration - a.start - a.duration)[0];
    const next = onTrack.filter((x) => x.start >= c.start + c.duration - 1e-6).sort((a, b) => a.start - b.start)[0];
    const blocked = new Set([current?.id, prev && footageOf(replacements.get(prev.id) ?? prev, feet, s)?.id, next && footageOf(replacements.get(next.id) ?? next, feet, s)?.id]);
    let options = feet.filter((m) => !blocked.has(m.id) && (m.kind === 'image' || m.duration + 1e-6 >= needed(c)));
    const weighted = options.filter((m) => settings.direction?.[m.id]?.weight !== 0);
    if (weighted.length) options = weighted;
    if (!options.length) continue;
    const elsewhere = new Set(s.clips.filter((x) => x.id !== c.id && x.take === c.take).map((x) => footageOf(replacements.get(x.id) ?? x, feet, s)?.id));
    const fresh = options.filter((m) => !elsewhere.has(m.id) && !used.has(m.id));
    if (fresh.length) options = fresh;
    const m = options[Math.floor(Math.random() * options.length)];
    used.add(m.id);
    const span = needed(c);
    const avoid = s.clips.filter((x) => x.id !== c.id && x.mediaId === (m.srcId ?? m.id))
      .map((x) => sourceRange(x, s.media.find((a) => a.id === x.mediaId)!, new Map(s.modules.map((a) => [a.id, a]))))
      .map((r) => ({ t0: Math.max(0, r.from - (m.from ?? 0)), t1: Math.min(m.duration, r.to - (m.from ?? 0)) }));
    const info = sampledNow.get(m.id)?.info;
    const room = Math.max(0, m.duration - span);
    const offset = m.kind === 'video' ? info ? Math.min(room, Math.max(0, bestIn(info, span, 0.5, avoid, Math.random))) : Math.random() * room : 0;
    const base = makeClip({ mediaId: m.srcId ?? m.id });
    const newClip: Clip = {
      ...c, mediaId: m.srcId ?? m.id, in: (m.from ?? 0) + offset,
      subject: undefined, link: undefined, aiMatte: undefined, matteEdit: undefined,
      transform: { ...DEFAULT_TRANSFORM }, keys: m.kind === 'image' && !c.subject ? { ...c.keys } : {},
      remap: m.kind === 'image' && c.remap.moduleId === 'remap-curve' ? base.remap : c.remap,
      effects: c.effects?.filter((fx) => !(fx.moduleId === CLIP_MASK_ID && fx.base) && fx.moduleId !== FOLLOW_PUSH_ID),
    };
    if (m.crop) {
      const aspect = (m.width || 16) / (m.height || 9);
      const frame = s.format.w / s.format.h;
      newClip.fit = 'cover';
      Object.assign(newClip, cropClip(newClip, m.crop, aspect, frame, false));
      const win = cropWindow(m.crop, aspect, frame);
      if (win.w < 0.999 || win.h < 0.999) newClip.effects = [...(newClip.effects ?? []), {
        id: uid(), moduleId: CLIP_MASK_ID, params: {}, base: true,
        mask: { ...DEFAULT_MASK, shape: 'rect', invert: false, x: 0, y: 0, w: win.w, h: win.h, feather: 0, rotation: 0 },
      }];
    }
    replacements.set(id, newClip);
  }
  if (replacements.size) {
    beginHistoryTransaction();
    try {
    useStore.setState({ clips: s.clips.map((c) => replacements.get(c.id) ?? c) });
    const board = settings.song?.board;
    const take = settings.lastTake?.id;
    const audio = s.audios.find((a) => a.take === take && a.mediaId === settings.song?.mediaId);
    const src = audio && musicSource(s, audio);
    if (board && take && src && board.n === src.beats.length) {
      const shots = [...board.shots];
      const starts = [0, ...board.cuts.map((x) => x.b)];
      for (const [id, clip] of replacements) {
        if (clip.take !== take) continue;
        const b0 = starts.find((b) => Math.abs(src.time(b) - clip.start) <= 1 / 60 + 1e-6);
        const chosen = feet.find((m) => m.id === footageOf(clip, feet, useStore.getState())?.id);
        if (b0 === undefined || !chosen) continue;
        const pin = { b0, mediaId: chosen.id, in: Math.max(0, clip.in - (chosen.from ?? 0)) };
        const i = shots.findIndex((x) => Math.abs(x.b0 - b0) < 1e-6);
        if (i >= 0) shots[i] = pin; else shots.push(pin);
      }
      useAutoEdit.getState().set({ song: { ...settings.song!, board: { ...board, shots: shots.sort((a, b) => a.b0 - b.b0) } },
        lastTake: { id: take, sig: takeSig(useStore.getState(), take) } });
    }
    } finally { endHistoryTransaction(true); }
  }
  return replacements.size;
}
