import { useSession } from '../src/sessionStore';
import { useStore, type TrackKind } from '../src/store';

/** Converts numeric lanes in old test fixtures at the store boundary. */
export function setTrackFixture(input: any): void {
  const state = useStore.getState();
  const patch = typeof input === 'function' ? input(state) : input;
  const tracks = Object.fromEntries((['video', 'fx', 'audio'] as const).map((kind) =>
    [kind, (patch.tracks?.[kind] ?? state.tracks[kind]).map((t: any, i: number) => ({ ...t, id: t.id || `${kind}-${i}` }))])) as typeof state.tracks;
  const lists = { clips: 'video', anims: 'video', effects: 'fx', audios: 'audio' } as const;
  const converted: Record<string, unknown> = {};
  for (const [list, kind] of Object.entries(lists) as [keyof typeof lists, TrackKind][]) {
    if (!patch[list]) continue;
    converted[list] = patch[list].map((item: any) => {
      if (typeof item.track !== 'number' && item.trackId) return item;
      const { track, ...rest } = item;
      return { ...rest, trackId: tracks[kind][typeof track === 'number' ? track : 0]?.id ?? '' };
    });
  }
  const activeTrack = patch.activeTrack?.idx !== undefined
    ? { kind: patch.activeTrack.kind, id: tracks[patch.activeTrack.kind as TrackKind][patch.activeTrack.idx]?.id ?? '' }
    : patch.activeTrack;
  const { selection, selected, clipboard, activeTrack: _activeTrack, ...projectPatch } = patch;
  useStore.setState({ ...projectPatch, tracks, ...converted });
  useSession.setState({
    ...(selection === undefined ? {} : { selection }),
    ...(selected === undefined ? {} : { selected }),
    ...(clipboard === undefined ? {} : { clipboard }),
    ...(activeTrack === undefined ? {} : { activeTrack }),
  });
}

export const trackNumber = (kind: TrackKind, trackId: string): number =>
  useStore.getState().tracks[kind].findIndex((t) => t.id === trackId);
