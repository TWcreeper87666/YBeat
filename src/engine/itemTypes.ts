import type { AnimItem, AudioClip, Clip, FxItem } from '../store';
import type { TrackKind } from './tracks';
import type { Timeline } from './projectDoc';
import { SPEED_VARIANTS, type SpeedVariant } from './speedRamp';

export type ItemType = 'clip' | 'effect' | 'audio' | 'anim';
export type AnyItem = Clip | FxItem | AudioClip | AnimItem;

export interface ValidationContext {
  obj(v: unknown, path: string): Record<string, unknown>;
  arr(v: unknown, path: string): unknown[];
  unique(items: unknown[], path: string): Set<string>;
  num(v: unknown, path: string): number;
  ref(v: unknown, ids: Set<string>, path: string): void;
  mediaIds: Set<string>;
  moduleIds: Set<string>;
  tracks: Timeline['tracks'];
  lane(v: Record<string, unknown>, path: string, kind: TrackKind): void;
  time(v: Record<string, unknown>, path: string, fields: string[]): void;
  moduleRef(v: unknown, path: string): void;
  fxList(v: unknown, path: string): void;
}

export interface ItemDef<T> {
  list: 'clips' | 'effects' | 'audios' | 'anims';
  kind: TrackKind;
  mediaRefs(item: T): string[];
  moduleRefs(item: T): string[];
  relinkMedia(item: T, from: string, to: string): T;
  relinkModule(item: T, from: string, to: string): T;
  validate(item: unknown, path: string, ctx: ValidationContext): void;
}

export const ITEM_TYPES: { clip: ItemDef<Clip>; effect: ItemDef<FxItem>; audio: ItemDef<AudioClip>; anim: ItemDef<AnimItem> } = {
  clip: {
    list: 'clips', kind: 'video',
    mediaRefs: (c) => c.text ? [] : [c.mediaId],
    moduleRefs: (c) => [c.remap.moduleId, ...(c.transitionIn ? [c.transitionIn.moduleId] : []),
      ...(c.transitionOut ? [c.transitionOut.moduleId] : []), ...(c.effects ?? []).map((f) => f.moduleId)],
    relinkMedia: (c, from, to) => c.mediaId === from ? { ...c, mediaId: to } : c,
    relinkModule: (c, from, to) => {
      if (!ITEM_TYPES.clip.moduleRefs(c).includes(from)) return c;
      return { ...c,
        remap: c.remap.moduleId === from ? { ...c.remap, moduleId: to } : c.remap,
        transitionIn: c.transitionIn?.moduleId === from ? { ...c.transitionIn, moduleId: to } : c.transitionIn,
        transitionOut: c.transitionOut?.moduleId === from ? { ...c.transitionOut, moduleId: to } : c.transitionOut,
        effects: c.effects?.map((f) => f.moduleId === from ? { ...f, moduleId: to } : f),
      };
    },
    validate: (x, path, ctx) => { const v = ctx.obj(x, path); ctx.lane(v, path, 'video'); ctx.time(v, path, ['in']);
      if (v.audio !== undefined) {
        const audio = ctx.obj(v.audio, `${path}.audio`);
        for (const key of ['volume', 'fadeIn', 'fadeOut']) ctx.num(audio[key], `${path}.audio.${key}`);
        if (audio.muted !== undefined && audio.muted !== true) throw new Error(`${path}.audio.muted`);
        if (audio.regions !== undefined) ctx.arr(audio.regions, `${path}.audio.regions`).forEach((r, i) => {
          const region = ctx.obj(r, `${path}.audio.regions[${i}]`);
          ctx.num(region.a, `${path}.audio.regions[${i}].a`);
          ctx.num(region.b, `${path}.audio.regions[${i}].b`);
        });
      }
      if (!v.text) ctx.ref(v.mediaId, ctx.mediaIds, `${path}.mediaId`);
      const remap = ctx.obj(v.remap, `${path}.remap`);
      // An older project may contain a removed built-in remap. Evaluation uses normal playback for it.
      if (typeof remap.moduleId !== 'string' || !remap.moduleId) throw new Error(`${path}.remap.moduleId`);
      ctx.obj(remap.params, `${path}.remap.params`);
      if (remap.beat !== undefined) {
        const beat = ctx.obj(remap.beat, `${path}.remap.beat`);
        if (!SPEED_VARIANTS.includes(beat.variant as SpeedVariant)) throw new Error(`${path}.remap.beat.variant`);
        ctx.num(beat.intensity, `${path}.remap.beat.intensity`);
        const times = ctx.arr(beat.beatTimes, `${path}.remap.beat.beatTimes`);
        if (times.length < 2) throw new Error(`${path}.remap.beat.beatTimes`);
        times.forEach((t, i) => { ctx.num(t, `${path}.remap.beat.beatTimes[${i}]`); if (i && (t as number) <= (times[i - 1] as number)) throw new Error(`${path}.remap.beat.beatTimes[${i}]`); });
        if (beat.hitBeat !== undefined) ctx.num(beat.hitBeat, `${path}.remap.beat.hitBeat`);
        if (beat.boost !== undefined) ctx.num(beat.boost, `${path}.remap.beat.boost`);
        if (beat.spanBeats !== undefined) ctx.num(beat.spanBeats, `${path}.remap.beat.spanBeats`);
        if (beat.beatOrigin !== undefined) ctx.num(beat.beatOrigin, `${path}.remap.beat.beatOrigin`);
      }
      for (const key of ['transitionIn', 'transitionOut']) if (v[key]) ctx.moduleRef(v[key], `${path}.${key}`);
      if (v.effects !== undefined) ctx.fxList(v.effects, `${path}.effects`);
    },
  },
  effect: {
    list: 'effects', kind: 'fx', mediaRefs: () => [],
    moduleRefs: (e) => [e.moduleId, ...(e.stack ?? []).map((f) => f.moduleId)],
    relinkMedia: (e) => e,
    relinkModule: (e, from, to) => !ITEM_TYPES.effect.moduleRefs(e).includes(from) ? e : {
      ...e, moduleId: e.moduleId === from ? to : e.moduleId,
      stack: e.stack?.map((f) => f.moduleId === from ? { ...f, moduleId: to } : f),
    },
    validate: (x, path, ctx) => { const v = ctx.obj(x, path); ctx.lane(v, path, 'fx'); ctx.moduleRef(v, path);
      if (v.kind !== undefined && v.kind !== 'remap') throw new Error(`${path}.kind`);
      if (v.kind === 'remap') {
        const remap = ctx.obj(v.remap, `${path}.remap`);
        if (typeof remap.moduleId !== 'string' || !remap.moduleId) throw new Error(`${path}.remap.moduleId`);
        ctx.obj(remap.params, `${path}.remap.params`);
        if (remap.beat !== undefined) {
          const beat = ctx.obj(remap.beat, `${path}.remap.beat`);
          if (!SPEED_VARIANTS.includes(beat.variant as SpeedVariant)) throw new Error(`${path}.remap.beat.variant`);
          ctx.num(beat.intensity, `${path}.remap.beat.intensity`);
          const times = ctx.arr(beat.beatTimes, `${path}.remap.beat.beatTimes`);
          if (times.length < 2) throw new Error(`${path}.remap.beat.beatTimes`);
          times.forEach((t, i) => { ctx.num(t, `${path}.remap.beat.beatTimes[${i}]`); if (i && (t as number) <= (times[i - 1] as number)) throw new Error(`${path}.remap.beat.beatTimes[${i}]`); });
        }
      }
      if (v.stack !== undefined) ctx.fxList(v.stack, `${path}.stack`); },
  },
  audio: {
    list: 'audios', kind: 'audio', mediaRefs: (a) => [a.mediaId], moduleRefs: () => [],
    relinkMedia: (a, from, to) => a.mediaId === from ? { ...a, mediaId: to } : a,
    relinkModule: (a) => a,
    validate: (x, path, ctx) => { const v = ctx.obj(x, path); ctx.lane(v, path, 'audio'); ctx.time(v, path, ['in']); ctx.ref(v.mediaId, ctx.mediaIds, `${path}.mediaId`); if (v.muted !== undefined && v.muted !== true) throw new Error(`${path}.muted`); },
  },
  anim: {
    list: 'anims', kind: 'video',
    mediaRefs: (a) => a.slots.flatMap((s) => s.mediaId ? [s.mediaId] : []),
    moduleRefs: (a) => a.layers.flatMap((l) => (l.effects ?? []).map((f) => f.moduleId)),
    relinkMedia: (a, from, to) => a.slots.some((s) => s.mediaId === from)
      ? { ...a, slots: a.slots.map((s) => s.mediaId === from ? { ...s, mediaId: to } : s) } : a,
    relinkModule: (a, from, to) => !ITEM_TYPES.anim.moduleRefs(a).includes(from) ? a : {
      ...a, layers: a.layers.map((l) => l.effects?.some((f) => f.moduleId === from)
        ? { ...l, effects: l.effects.map((f) => f.moduleId === from ? { ...f, moduleId: to } : f) } : l),
    },
    validate: (x, path, ctx) => { const v = ctx.obj(x, path); ctx.lane(v, path, 'video');
      const slots = ctx.arr(v.slots, `${path}.slots`), slotIds = ctx.unique(slots, `${path}.slots`);
      slots.forEach((x, j) => { const sl = ctx.obj(x, `${path}.slots[${j}]`); if (sl.mediaId != null) ctx.ref(sl.mediaId, ctx.mediaIds, `${path}.slots[${j}].mediaId`); ctx.num(sl.sourceTime, `${path}.slots[${j}].sourceTime`); });
      const layers = ctx.arr(v.layers, `${path}.layers`); ctx.unique(layers, `${path}.layers`);
      layers.forEach((x, j) => { const layer = ctx.obj(x, `${path}.layers[${j}]`); ctx.ref(layer.slotId, slotIds, `${path}.layers[${j}].slotId`); ctx.time(layer, `${path}.layers[${j}]`, ['fromBeat', 'toBeat']); ctx.obj(layer.keys, `${path}.layers[${j}].keys`); if (layer.effects !== undefined) ctx.fxList(layer.effects, `${path}.layers[${j}].effects`); });
    },
  },
};

export const ITEM_ORDER = Object.keys(ITEM_TYPES) as ItemType[];
export const LIST = Object.fromEntries(ITEM_ORDER.map((type) => [type, ITEM_TYPES[type].list])) as { [K in ItemType]: typeof ITEM_TYPES[K]['list'] };
export const KIND_OF = Object.fromEntries(ITEM_ORDER.map((type) => [type, ITEM_TYPES[type].kind])) as Record<ItemType, TrackKind>;

export function forEachItem(t: Timeline, fn: (type: ItemType, item: AnyItem) => void): void {
  for (const type of ITEM_ORDER) for (const item of t[LIST[type]] as AnyItem[]) fn(type, item);
}

export function mediaUseCount(t: Partial<Timeline>, id: string): number {
  let count = 0;
  for (const type of ITEM_ORDER) for (const item of (t[LIST[type]] ?? []) as AnyItem[])
    if ((ITEM_TYPES[type].mediaRefs as (item: AnyItem) => string[])(item).includes(id)) count++;
  return count;
}
