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
  return { project: changed ? project as T : saved, changed };
}

/** Reads the local autosave and persists a one-time upgrade before the caller restores it. */
export async function loadUpgradedLocalProject<T>(read: () => Promise<T>, write: (project: T) => Promise<unknown>): Promise<T> {
  const { project, changed } = upgradeLocalProject(await read());
  if (changed) await write(project);
  return project;
}
