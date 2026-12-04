import type { Media } from '../store';
import { matteAt, MATTE_SIZE } from './matte';
import { editedMatte, type CutoutEdit } from './cutoutEdit';
import { scoreMatte, type MatteScore } from './subjectPop';

export type MatteBox = [number, number, number, number];
const scores = new Map<string, MatteScore>();
const matteIds = new WeakMap<Uint8Array, number>();
let nextMatteId = 0;
export function matteDataId(data: Uint8Array): number {
  let id = matteIds.get(data);
  if (!id) { id = ++nextMatteId; matteIds.set(data, id); }
  return id;
}

/** Bounding box of the matte actually rendered for this media and edit. */
export function finalMatteScore(media: Media, time: number, edit?: CutoutEdit | null): MatteScore | undefined {
  const m = matteAt(media, media.kind === 'image' ? 0 : time);
  if (!m) return undefined;
  const applied = edit?.mediaId === media.id && !!edit.fix.length ? edit : null;
  const key = `${media.id}:${media.url}:${m.idx}:${matteDataId(m.data)}:${applied ? JSON.stringify(applied.fix) : ''}:${media.width}x${media.height}`;
  const hit = scores.get(key);
  if (hit) return hit;
  const data = applied ? editedMatte({ data: m.data, size: MATTE_SIZE }, applied.fix,
    (media.width || 1) / Math.max(1, media.height || 1), `${media.id}:${media.url}:${m.idx}:${matteDataId(m.data)}`) : m.data;
  const score = scoreMatte(data, applied ? Math.round(Math.sqrt(data.length)) : MATTE_SIZE);
  if (scores.size >= 128) scores.delete(scores.keys().next().value!);
  scores.set(key, score);
  return score;
}

export function finalMatteBox(media: Media, time: number, edit?: CutoutEdit | null): MatteBox | undefined {
  const score = finalMatteScore(media, time, edit);
  return score ? (score.area ? score.bbox : [0, 0, 1, 1]) : undefined;
}
