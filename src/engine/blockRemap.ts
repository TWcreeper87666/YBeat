import { fxLevel, trackIndex, type Clip, type FxItem, type Media, type Module, type Tracks } from '../store';
import { clipSource } from './remap';

export interface BlockRemapContext {
  effects: FxItem[];
  tracks: Tracks;
  modules: Map<string, Module>;
}

/** Map timeline time through the active speed blocks below the clip's video track. */
export function warpedTimelineTime(clip: Clip, t: number, ctx: BlockRemapContext): number {
  const videoTrack = trackIndex(ctx.tracks, 'video', clip.trackId);
  if (videoTrack < 0) return t;
  const blocks = ctx.effects.filter((e) => e.kind === 'remap' && e.remap &&
    t >= e.start && t < e.start + e.duration &&
    !ctx.tracks.fx.find((tr) => tr.id === e.trackId)?.hidden &&
    fxLevel(ctx.tracks, trackIndex(ctx.tracks, 'fx', e.trackId)) > videoTrack)
    .sort((a, b) => trackIndex(ctx.tracks, 'fx', a.trackId) - trackIndex(ctx.tracks, 'fx', b.trackId));
  let mapped = t;
  for (const block of blocks) {
    const probe = { ...clip, in: 0, rate: 1, duration: block.duration, remap: block.remap! };
    const media = { duration: 1e9 } as Media;
    mapped = block.start + clipSource(probe, mapped - block.start, media, ctx.modules).src;
  }
  return mapped;
}

/** Video source time, with block warp before the clip's own speed remap. */
export function blockClipSource(clip: Clip, t: number, media: Media, ctx: BlockRemapContext) {
  const sourceAt = (time: number) => clipSource(clip, warpedTimelineTime(clip, time, ctx) - clip.start, media, ctx.modules).src;
  const src = sourceAt(t);
  return { src, rate: (sourceAt(t + 1 / 60) - src) * 60 };
}
