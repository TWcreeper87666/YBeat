import { BUILTIN_MODULES } from '../modules/builtin';
import type { Module } from '../modules/builtin';
import type { AeDoc } from './projectDoc';
import { TIMELINE_KEYS, type ProjectDoc, type Timeline } from './projectDoc';

export interface ValidProject extends Omit<ProjectDoc, 'anims' | 'markers' | 'format'> {
  anims?: ProjectDoc['anims']; markers?: ProjectDoc['markers']; format?: ProjectDoc['format'];
  modules?: Module[];
  autoEdit?: Pick<AeDoc, 'pick' | 'segs'> & Partial<Omit<AeDoc, 'pick' | 'segs'>>;
}

/** Throws with the path of the first invalid field. No store or browser state is touched. */
export function validateProject(input: unknown): ValidProject {
  const fail = (path: string): never => { throw new Error(path); };
  const obj = (v: unknown, path: string): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : fail(path);
  const arr = (v: unknown, path: string): unknown[] => Array.isArray(v) ? v : fail(path);
  const str = (v: unknown, path: string) => typeof v === 'string' ? v : fail(path);
  const num = (v: unknown, path: string) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fail(path);
  const finite = (v: unknown, path: string) => typeof v === 'number' && Number.isFinite(v) ? v : fail(path);
  const id = (v: unknown, path: string) => { const x = str(v, path); if (!x) fail(path); return x; };
  const unique = (items: unknown[], path: string) => {
    const seen = new Set<string>();
    items.forEach((v, i) => { const key = id(obj(v, `${path}[${i}]`).id, `${path}[${i}].id`); if (seen.has(key)) fail(`${path}[${i}].id`); seen.add(key); });
    return seen;
  };
  const p = obj(input, 'project');
  const media = arr(p.media, 'media'), clips = arr(p.clips, 'clips'), effects = arr(p.effects, 'effects'), audios = arr(p.audios, 'audios');
  const anims = p.anims === undefined ? [] : arr(p.anims, 'anims');
  const markers = p.markers === undefined ? [] : arr(p.markers, 'markers');
  const modules = p.modules === undefined ? [] : arr(p.modules, 'modules');
  const mediaIds = unique(media, 'media');
  const moduleIds = unique(modules, 'modules');
  for (const m of BUILTIN_MODULES) moduleIds.add(m.id);
  const timelineIds = new Set<string>();
  const lists = { clips, effects, audios, anims, markers };
  for (const name of [...TIMELINE_KEYS.filter((key) => key !== 'tracks'), 'markers'] as (keyof typeof lists)[]) {
    const list = lists[name];
    for (const key of unique(list, name)) { if (timelineIds.has(key)) fail(`${name}.id`); timelineIds.add(key); }
  }
  const tracks = obj(p.tracks, 'tracks');
  for (const kind of ['video', 'fx', 'audio']) arr(tracks[kind], `tracks.${kind}`).forEach((v, i) => obj(v, `tracks.${kind}[${i}]`));
  const ref = (v: unknown, ids: Set<string>, path: string) => { if (!ids.has(id(v, path))) fail(path); };
  const footageRef = (v: unknown, path: string) => { const key = id(v, path), at = key.indexOf('@'); if (!mediaIds.has(key) && (at < 0 || !mediaIds.has(key.slice(0, at)))) fail(path); };
  const time = (v: Record<string, unknown>, path: string, fields: string[]) => fields.forEach((key) => num(v[key], `${path}.${key}`));
  const lane = (v: Record<string, unknown>, path: string, kind: string, tr: Record<string, unknown>) => {
    const n = num(v.track, `${path}.track`);
    if (!Number.isInteger(n) || n >= (tr[kind] as unknown[]).length) fail(`${path}.track`);
    time(v, path, ['start', 'duration']);
  };
  const moduleRef = (v: unknown, path: string) => { const item = obj(v, path); ref(item.moduleId, moduleIds, `${path}.moduleId`); obj(item.params, `${path}.params`); };
  const fxList = (v: unknown, path: string) => { const list = arr(v, path); unique(list, path); list.forEach((f, i) => moduleRef(f, `${path}[${i}]`)); };
  const validateSong = (v: unknown, path: string) => {
    if (v == null) return;
    const song = obj(v, path); ref(song.mediaId, mediaIds, `${path}.mediaId`); time(song, path, ['a', 'b']);
    for (const key of ['board', 'plan']) if (song[key] !== undefined) {
      const part = obj(song[key], `${path}.${key}`);
      arr(part.shots, `${path}.${key}.shots`).forEach((x, i) => footageRef(obj(x, `${path}.${key}.shots[${i}]`).mediaId, `${path}.${key}.shots[${i}].mediaId`));
      if (part.pops !== undefined) arr(part.pops, `${path}.${key}.pops`).forEach((x, i) => {
        const pop = obj(x, `${path}.${key}.pops[${i}]`);
        footageRef(pop.mediaId, `${path}.${key}.pops[${i}].mediaId`);
        if (pop.revealMediaId !== undefined) footageRef(pop.revealMediaId, `${path}.${key}.pops[${i}].revealMediaId`);
      });
    }
  };
  const timeline = (value: Timeline, base: string) => {
    const { clips: c, effects: e, audios: a, anims: an, tracks: tr } = value;
    c.forEach((x, i) => { const path = `${base}clips[${i}]`, v = obj(x, path); lane(v, path, 'video', tr); time(v, path, ['in']);
      if (!v.text) ref(v.mediaId, mediaIds, `${path}.mediaId`);
      moduleRef(v.remap, `${path}.remap`);
      for (const key of ['transitionIn', 'transitionOut']) if (v[key]) moduleRef(v[key], `${path}.${key}`);
      if (v.effects !== undefined) fxList(v.effects, `${path}.effects`);
    });
    e.forEach((x, i) => { const path = `${base}effects[${i}]`, v = obj(x, path); lane(v, path, 'fx', tr); moduleRef(v, path); if (v.stack !== undefined) fxList(v.stack, `${path}.stack`); });
    a.forEach((x, i) => { const path = `${base}audios[${i}]`, v = obj(x, path); lane(v, path, 'audio', tr); time(v, path, ['in']); ref(v.mediaId, mediaIds, `${path}.mediaId`); });
    an.forEach((x, i) => { const path = `${base}anims[${i}]`, v = obj(x, path); lane(v, path, 'video', tr);
      const slots = arr(v.slots, `${path}.slots`), slotIds = unique(slots, `${path}.slots`);
      slots.forEach((x, j) => { const sl = obj(x, `${path}.slots[${j}]`); if (sl.mediaId != null) ref(sl.mediaId, mediaIds, `${path}.slots[${j}].mediaId`); num(sl.sourceTime, `${path}.slots[${j}].sourceTime`); });
      const layers = arr(v.layers, `${path}.layers`); unique(layers, `${path}.layers`);
      layers.forEach((x, j) => { const layer = obj(x, `${path}.layers[${j}]`); ref(layer.slotId, slotIds, `${path}.layers[${j}].slotId`); time(layer, `${path}.layers[${j}]`, ['fromBeat', 'toBeat']); obj(layer.keys, `${path}.layers[${j}].keys`); if (layer.effects !== undefined) fxList(layer.effects, `${path}.layers[${j}].effects`); });
    });
  };
  media.forEach((x, i) => { const path = `media[${i}]`, v = obj(x, path); str(v.name, `${path}.name`); if (!['image', 'video', 'audio'].includes(String(v.kind))) fail(`${path}.kind`); time(v, path, ['width', 'height', 'duration']); });
  modules.forEach((x, i) => { const path = `modules[${i}]`, v = obj(x, path); str(v.name, `${path}.name`); str(v.code, `${path}.code`); if (!['effect', 'transition', 'remap'].includes(String(v.kind))) fail(`${path}.kind`); });
  timeline({ clips, effects, audios, anims, tracks } as unknown as Timeline, '');
  markers.forEach((x, i) => { const v = obj(x, `markers[${i}]`); num(v.t, `markers[${i}].t`); str(v.name, `markers[${i}].name`); });
  if (p.format !== undefined) { const f = obj(p.format, 'format'); num(f.w, 'format.w'); num(f.h, 'format.h'); }
  if (p.autoEdit !== undefined) {
    const ae = obj(p.autoEdit, 'autoEdit'); if (ae.pick !== 'all' && ae.pick !== 'list') fail('autoEdit.pick');
    const segs = arr(ae.segs, 'autoEdit.segs'); unique(segs, 'autoEdit.segs');
    segs.forEach((x, i) => { const path = `autoEdit.segs[${i}]`, v = obj(x, path); ref(v.mediaId, mediaIds, `${path}.mediaId`); time(v, path, ['a', 'b']); });
    if (ae.lead != null) { const lead = obj(ae.lead, 'autoEdit.lead'); arr(lead.emb, 'autoEdit.lead.emb').forEach((x, i) => finite(x, `autoEdit.lead.emb[${i}]`)); str(lead.thumb, 'autoEdit.lead.thumb'); }
    validateSong(ae.song, 'autoEdit.song');
    if (ae.lastTake != null) id(obj(ae.lastTake, 'autoEdit.lastTake').id, 'autoEdit.lastTake.id');
    const takes = ae.takes === undefined ? [] : arr(ae.takes, 'autoEdit.takes'); unique(takes, 'autoEdit.takes');
    takes.forEach((x, i) => { const path = `autoEdit.takes[${i}]`, t = obj(x, path); str(t.name, `${path}.name`); num(t.duration, `${path}.duration`);
      const tt = obj(t.tracks, `${path}.tracks`); for (const kind of ['video', 'fx', 'audio']) arr(tt[kind], `${path}.tracks.${kind}`).forEach((v, j) => obj(v, `${path}.tracks.${kind}[${j}]`));
      const cs = arr(t.clips, `${path}.clips`), es = arr(t.effects, `${path}.effects`), as = arr(t.audios, `${path}.audios`), ans = arr(t.anims, `${path}.anims`);
      for (const [kind, list] of Object.entries({ clips: cs, effects: es, audios: as, anims: ans })) unique(list, `${path}.${kind}`);
      timeline({ clips: cs, effects: es, audios: as, anims: ans, tracks: tt } as unknown as Timeline, `${path}.`);
      validateSong(t.song, `${path}.song`);
    });
  }
  return input as ValidProject;
}
