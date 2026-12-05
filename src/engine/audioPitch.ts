import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { audioInputOf, useStore, type AudioClip } from '../store';

type Region = NonNullable<AudioClip['regions']>[number];

export type NoteEdit = 'pitch' | 'stretch' | 'all';

export function hasNoteEdit(region: Region | undefined, edit: NoteEdit = 'all'): boolean {
  if (!region) return false;
  return (edit !== 'stretch' && region.pitch !== undefined)
    || (edit !== 'pitch' && region.stretch !== undefined && Math.abs(region.stretch - 1) > 1e-6);
}

/** Clear fields that have already been retimed by stretchAudioNote. Keep gain edits. */
export function withoutNoteEdit(region: Region, edit: NoteEdit): Region | null {
  const pitch = edit === 'stretch' ? region.pitch : undefined;
  const stretch = edit === 'pitch' || Math.abs((region.stretch ?? 1) - 1) > 1e-6 ? region.stretch : undefined;
  return pitch !== undefined || (stretch !== undefined && Math.abs(stretch - 1) > 1e-6) || region.gain !== undefined
    ? { ...region, ...(edit !== 'stretch' ? { pitch: undefined } : {}),
        ...(edit !== 'pitch' && region.stretch !== undefined && stretch === undefined ? { stretch: undefined } : {}) }
    : null;
}

export function resetNoteEdits(regions: Region[], edit: NoteEdit, ids?: ReadonlySet<string>): Region[] {
  return regions.flatMap((region) => {
    if (ids && !ids.has(region.id)) return [region];
    if (!hasNoteEdit(region, edit) && !(edit !== 'pitch' && region.stretch !== undefined && stretchIsOne(region.stretch))) return [region];
    const cleared = withoutNoteEdit(region, edit);
    return cleared ? [cleared] : [];
  });
}

const stretchIsOne = (stretch: number) => Math.abs(stretch - 1) <= 1e-6;

/** Use the drag path for timing, then clear note metadata in one undo step. */
export function resetAudioNotes(id: string, edit: NoteEdit, ids?: ReadonlySet<string>): void {
  const initial = audioInputOf(useStore.getState(), id)?.regions ?? [];
  const targets = initial.filter((region) => (!ids || ids.has(region.id)) && hasNoteEdit(region, edit));
  if (!targets.length) return;
  beginHistoryTransaction();
  try {
    if (edit !== 'pitch') for (const region of targets) {
      if (hasNoteEdit(region, 'stretch')) useStore.getState().stretchAudioNote(id, region.a, region.b, 1);
    }
    const clip = audioInputOf(useStore.getState(), id);
    if (clip?.regions) {
      const patch = { regions: resetNoteEdits(clip.regions, edit, new Set(targets.map((region) => region.id))) };
      const store = useStore.getState();
      if (store.clips.some((c) => c.id === id)) store.updateClipAudio(id, patch);
      else store.updateAudio(id, patch);
    }
  } finally { endHistoryTransaction(true); }
}
