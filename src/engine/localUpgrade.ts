/** Upgrades only the locally stored project. Imported packs use strict validation. */
export function upgradeLocalProject<T>(saved: T): { project: T; changed: boolean } {
  if (!saved || typeof saved !== 'object') return { project: saved, changed: false };
  const project = structuredClone(saved) as Record<string, unknown>;
  let changed = false;
  const kinds = ['video', 'fx', 'audio'] as const;
  const upgradeTimeline = (timeline: Record<string, unknown>) => {
    const tracks = timeline.tracks as Record<string, unknown[]> | undefined;
    if (!tracks) return;
    for (const kind of kinds) for (const track of tracks[kind] ?? []) {
      if (!track || typeof track !== 'object') continue;
      const row = track as Record<string, unknown>;
      if (typeof row.id !== 'string' || !row.id) { row.id = crypto.randomUUID(); changed = true; }
    }
    for (const [list, kind] of [['clips', 'video'], ['anims', 'video'], ['effects', 'fx'], ['audios', 'audio']] as const) {
      for (const item of timeline[list] as Record<string, unknown>[] ?? []) {
        if (typeof item.track === 'number') {
          item.trackId = (tracks[kind]?.[item.track] as { id?: string } | undefined)?.id ?? '';
          delete item.track;
          changed = true;
        }
      }
    }
    const walk = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(walk); return; }
      const row = value as Record<string, unknown>;
      if (row.from && typeof row.from === 'object') {
        const from = row.from as Record<string, unknown>;
        for (const kind of ['video', 'audio'] as const) {
          const ids = from[kind];
          if (!Array.isArray(ids) || !ids.some((x) => typeof x === 'number')) continue;
          from[kind] = ids.map((i) => typeof i === 'number' ? (tracks[kind]?.[i] as { id?: string } | undefined)?.id : i).filter((x) => typeof x === 'string');
          changed = true;
        }
      }
      Object.values(row).forEach(walk);
    };
    for (const list of ['clips', 'effects', 'anims']) walk(timeline[list]);
  };
  upgradeTimeline(project);
  const autoEdit = project.autoEdit as { takes?: Record<string, unknown>[] } | undefined;
  for (const take of autoEdit?.takes ?? []) upgradeTimeline(take);
  // Old board pins and sparse zones describe a different editing model. Keep the
  // rendered take timelines intact; song analysis will rebuild zone templates.
  const upgradeSong = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const song = value as Record<string, unknown>;
    if (song.blockVersion === 1) {
      const board = song.board as Record<string, unknown> | undefined;
      if (board && typeof board === 'object') for (const key of ['seeds', 'cuts', 'pops', 'overlays', 'trSpans', 'tr', 'speeds']) {
        if (key in board) { delete board[key]; changed = true; }
      }
      if (Array.isArray(song.zones)) for (const zone of song.zones) {
        if (!zone || typeof zone !== 'object') continue;
        const z = zone as Record<string, unknown>;
        for (const key of ['trRate', 'fxRate', 'rules', 'beatsPerShot', 'noPop', 'noSpeed']) {
          if (key in z) { delete z[key]; changed = true; }
        }
        if (Array.isArray(z.tr) || z.tr === null) { delete z.tr; changed = true; }
      }
      return;
    }
    if ('zones' in song || 'board' in song || 'plan' in song) {
      delete song.zones;
      delete song.board;
      delete song.plan;
      changed = true;
    }
    song.blockVersion = 1;
    changed = true;
  };
  upgradeSong((autoEdit as Record<string, unknown> | undefined)?.song);
  for (const take of autoEdit?.takes ?? []) upgradeSong(take.song);
  return { project: changed ? project as T : saved, changed };
}

/** Reads the local autosave and persists a one-time upgrade before the caller restores it. */
export async function loadUpgradedLocalProject<T>(read: () => Promise<T>, write: (project: T) => Promise<unknown>, writeCache?: (id: string, entry: { thumb?: Blob; peaks?: Float32Array; peaksPerSec?: number }) => Promise<unknown>): Promise<T> {
  const tracks = upgradeLocalProject(await read());
  const media = writeCache ? await upgradeLocalMediaCache(tracks.project, writeCache) : { project: tracks.project, changed: false };
  if (tracks.changed || media.changed) await write(media.project);
  return media.project;
}

/** Move legacy autosave payloads to the cache before committing the smaller document. */
export async function upgradeLocalMediaCache<T>(saved: T, writeCache: (id: string, entry: { thumb?: Blob; peaks?: Float32Array; peaksPerSec?: number }) => Promise<unknown>): Promise<{ project: T; changed: boolean }> {
  if (!saved || typeof saved !== 'object') return { project: saved, changed: false };
  const project = structuredClone(saved) as Record<string, unknown>;
  const media = project.media;
  if (!Array.isArray(media)) return { project: saved, changed: false };
  let changed = false;
  for (const item of media) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const entry: { thumb?: Blob; peaks?: Float32Array; peaksPerSec?: number } = {};
    if (Array.isArray(m.peaks) || m.peaks instanceof Float32Array) entry.peaks = Float32Array.from(m.peaks as ArrayLike<number>);
    if (typeof m.peaksPerSec === 'number') entry.peaksPerSec = m.peaksPerSec;
    if (typeof m.thumb === 'string' && m.thumb.startsWith('data:')) entry.thumb = await (await fetch(m.thumb)).blob();
    if (Object.keys(entry).length && typeof m.id === 'string') await writeCache(m.id, entry);
    for (const key of ['peaks', 'peaksPerSec', 'thumb']) if (key in m) { delete m[key]; changed = true; }
  }
  return { project: changed ? project as T : saved, changed };
}
