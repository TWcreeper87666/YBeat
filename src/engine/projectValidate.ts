import { BUILTIN_MODULES } from '../modules/builtin';
import { BUILTIN_COMBOS } from '../modules/combos';
import type { Module } from '../modules/builtin';
import type { AeDoc } from './projectDoc';
import { TIMELINE_KEYS, type ProjectDoc, type Timeline } from './projectDoc';
import { ITEM_ORDER, ITEM_TYPES, LIST, type ValidationContext } from './itemTypes';
import { AUDIO_EFFECTS } from './audioEffects';

export interface ValidProject extends Omit<ProjectDoc, 'anims' | 'markers' | 'format'> {
  anims?: ProjectDoc['anims']; markers?: ProjectDoc['markers']; format?: ProjectDoc['format'];
  modules?: Module[];
  autoEdit?: Partial<AeDoc>;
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
  const trackIds = new Set<string>();
  for (const kind of ['video', 'fx', 'audio']) arr(tracks[kind], `tracks.${kind}`).forEach((v, i) => {
    const path = `tracks.${kind}[${i}]`;
    const key = id(obj(v, path).id, `${path}.id`);
    if (trackIds.has(key)) fail(`${path}.id`);
    trackIds.add(key);
  });
  const ref = (v: unknown, ids: Set<string>, path: string) => { if (!ids.has(id(v, path))) fail(path); };
  const footageRef = (v: unknown, path: string) => { const key = id(v, path), at = key.indexOf('@'); if (!mediaIds.has(key) && (at < 0 || !mediaIds.has(key.slice(0, at)))) fail(path); };
  const time = (v: Record<string, unknown>, path: string, fields: string[]) => fields.forEach((key) => num(v[key], `${path}.${key}`));
  const lane = (v: Record<string, unknown>, path: string, kind: string, tr: Record<string, unknown>) => {
    if (v.track !== undefined) fail(`${path}.track`);
    const key = id(v.trackId, `${path}.trackId`);
    if (!(tr[kind] as { id: string }[]).some((t) => t.id === key)) fail(`${path}.trackId`);
    time(v, path, ['start', 'duration']);
  };
  const moduleRef = (v: unknown, path: string) => { const item = obj(v, path); ref(item.moduleId, moduleIds, `${path}.moduleId`); obj(item.params, `${path}.params`); };
  const fxList = (v: unknown, path: string) => { const list = arr(v, path); unique(list, path); list.forEach((f, i) => moduleRef(f, `${path}[${i}]`)); };
  const validateSong = (v: unknown, path: string) => {
    if (v == null) return;
    const song = obj(v, path); ref(song.mediaId, mediaIds, `${path}.mediaId`); time(song, path, ['a', 'b']);
    if (song.zones !== undefined) {
      let end = -Infinity;
      const zones = arr(song.zones, `${path}.zones`);
      for (const [i, value] of zones.entries()) {
        const at = `${path}.zones[${i}]`, z = obj(value, at);
        id(z.id, `${at}.id`); time(z, at, ['t0', 't1']);
        if (Number(z.t0) < end || Number(z.t1) <= Number(z.t0)) fail(at);
        end = Number(z.t1);
        if (z.cuts === undefined) continue; // legacy imports remain readable
        const cuts = obj(z.cuts, `${at}.cuts`);
        if (!['beats', 'energy', 'drum'].includes(String(cuts.mode))) fail(`${at}.cuts.mode`);
        if (cuts.beats !== undefined && (num(cuts.beats, `${at}.cuts.beats`) <= 0)) fail(`${at}.cuts.beats`);
        if (num(cuts.jitter, `${at}.cuts.jitter`) > 1) fail(`${at}.cuts.jitter`);
        const tr = obj(z.tr, `${at}.tr`), weights = obj(tr.w, `${at}.tr.w`);
        Object.entries(weights).forEach(([key, weight]) => num(weight, `${at}.tr.w.${key}`));
        if (num(tr.rate, `${at}.tr.rate`) > 1) fail(`${at}.tr.rate`);
        if (tr.beats !== undefined) num(tr.beats, `${at}.tr.beats`);
        const speed = obj(z.speed, `${at}.speed`), sw = obj(speed.w, `${at}.speed.w`);
        Object.entries(sw).forEach(([key, weight]) => num(weight, `${at}.speed.w.${key}`));
        if (num(speed.rate, `${at}.speed.rate`) > 1) fail(`${at}.speed.rate`);
        if (num(speed.intensity, `${at}.speed.intensity`) > 1) fail(`${at}.speed.intensity`);
        arr(z.fx, `${at}.fx`).forEach((raw, j) => { const fx = obj(raw, `${at}.fx[${j}]`);
          const fxId = id(fx.moduleId, `${at}.fx[${j}].moduleId`);
          if (!moduleIds.has(fxId) && !BUILTIN_COMBOS.some((c) => c.id === fxId) && !fxId.startsWith('combo:')) fail(`${at}.fx[${j}].moduleId`);
          if (!['beat', 'cut', 'accent', 'drop', 'section'].includes(String(fx.when)) ||
            num(fx.chance, `${at}.fx[${j}].chance`) > 1) fail(`${at}.fx[${j}]`);
        });
        const seeds = obj(z.seeds, `${at}.seeds`);
        for (const key of ['cuts', 'tr', 'speed', 'fx', 'shots']) num(seeds[key], `${at}.seeds.${key}`);
        if (z.locks !== undefined) arr(z.locks, `${at}.locks`).forEach((x, j) => id(x, `${at}.locks[${j}]`));
      }
      for (const [i, value] of zones.entries()) {
        const z = value as Record<string, unknown>;
        if (z.groupId !== undefined && (z.groupId === z.id || !zones.some((candidate) =>
          (candidate as Record<string, unknown>).id === z.groupId && !(candidate as Record<string, unknown>).groupId)))
          fail(`${path}.zones[${i}].groupId`);
      }
    }
    if (song.joints !== undefined) for (const [key, value] of Object.entries(obj(song.joints, `${path}.joints`))) {
      const at = `${path}.joints.${key}`, joint = obj(value, at);
      if (typeof joint.on !== 'boolean') fail(`${at}.on`);
      num(joint.seed, `${at}.seed`);
      for (const kind of ['pop', 'speed']) Object.entries(obj(joint[kind], `${at}.${kind}`))
        .forEach(([name, weight]) => num(weight, `${at}.${kind}.${name}`));
    }
    const checkCutout = (value: unknown, at: string) => {
      if (value === null) return;
      const cutout = obj(value, at);
      ref(cutout.mediaId, mediaIds, `${at}.mediaId`);
      if (cutout.time !== undefined) num(cutout.time, `${at}.time`);
      if (cutout.fix !== undefined) arr(cutout.fix, `${at}.fix`).forEach((raw, i) => {
        const fix = obj(raw, `${at}.fix[${i}]`);
        if (fix.op !== 'add' && fix.op !== 'erase') fail(`${at}.fix[${i}].op`);
        arr(fix.pts, `${at}.fix[${i}].pts`).forEach((point, j) => {
          const pair = arr(point, `${at}.fix[${i}].pts[${j}]`);
          if (pair.length !== 2) fail(`${at}.fix[${i}].pts[${j}]`);
          pair.forEach((n, k) => num(n, `${at}.fix[${i}].pts[${j}][${k}]`));
        });
      });
    };
    if (song.jointCards !== undefined) arr(song.jointCards, `${path}.jointCards`).forEach((raw, i) => {
      const at = `${path}.jointCards[${i}]`, card = obj(raw, at);
      id(card.id, `${at}.id`);
      if (card.cutout !== undefined) checkCutout(card.cutout, `${at}.cutout`);
      if (card.cutouts !== undefined) arr(card.cutouts, `${at}.cutouts`).forEach((cutout, j) => checkCutout(cutout, `${at}.cutouts[${j}]`));
    });
    for (const key of ['board', 'plan']) if (song[key] !== undefined) {
      const part = obj(song[key], `${path}.${key}`);
      if (key === 'board' && part.locks !== undefined) {
        const locks = arr(part.locks, `${path}.board.locks`);
        const seen = new Set<string>();
        locks.forEach((lock, i) => {
          const value = id(lock, `${path}.board.locks[${i}]`);
          if (seen.has(value)) fail(`${path}.board.locks[${i}]`);
          seen.add(value);
        });
      }
      if (key === 'board') {
        if (part.tr !== undefined) arr(part.tr, `${path}.board.tr`).forEach((x, i) => {
          const at = `${path}.board.tr[${i}]`, tr = obj(x, at);
          num(tr.b, `${at}.b`);
          if (tr.moduleId !== null) ref(tr.moduleId, moduleIds, `${at}.moduleId`);
          if (tr.beats !== undefined) num(tr.beats, `${at}.beats`);
        });
        if (part.speeds !== undefined) arr(part.speeds, `${path}.board.speeds`).forEach((x, i) => {
          const at = `${path}.board.speeds[${i}]`, speed = obj(x, at);
          num(speed.b0, `${at}.b0`);
          if (speed.variant !== null && !['beatPulse', 'hitRamp', 'drift', 'holdHit', 'rewindToCut', 'reverseForwardB', 'rewindReturn', 'beatBoomerang', 'slowPocket', 'tapeStop', 'whooshRamp', 'beatStutter'].includes(String(speed.variant))) fail(`${at}.variant`);
          if (speed.intensity !== undefined) num(speed.intensity, `${at}.intensity`);
        });
      }
      arr(part.shots, `${path}.${key}.shots`).forEach((x, i) => {
        const at = `${path}.${key}.shots[${i}]`, shot = obj(x, at);
        num(shot.b0, `${at}.b0`);
        footageRef(shot.mediaId, `${at}.mediaId`);
        if (shot.in !== undefined) num(shot.in, `${at}.in`);
        if (shot.speedShift !== undefined) finite(shot.speedShift, `${at}.speedShift`);
        if (shot.focus !== undefined) {
          const focus = obj(shot.focus, `${at}.focus`);
          const x = num(focus.x, `${at}.focus.x`), y = num(focus.y, `${at}.focus.y`);
          const w = num(focus.w, `${at}.focus.w`), h = num(focus.h, `${at}.focus.h`);
          num(focus.t, `${at}.focus.t`);
          if (w <= 0 || h <= 0 || x - w / 2 < -0.000001 || y - h / 2 < -0.000001 ||
            x + w / 2 > 1.000001 || y + h / 2 > 1.000001) fail(`${at}.focus`);
        }
      });
      if (part.pops !== undefined) arr(part.pops, `${path}.${key}.pops`).forEach((x, i) => {
        const pop = obj(x, `${path}.${key}.pops[${i}]`);
        footageRef(pop.mediaId, `${path}.${key}.pops[${i}].mediaId`);
        if (pop.revealMediaId !== undefined) footageRef(pop.revealMediaId, `${path}.${key}.pops[${i}].revealMediaId`);
        if (pop.extraMediaIds !== undefined) arr(pop.extraMediaIds, `${path}.${key}.pops[${i}].extraMediaIds`).forEach((mId, j) =>
          footageRef(mId, `${path}.${key}.pops[${i}].extraMediaIds[${j}]`));
        const checkEdit = (value: unknown, at: string) => { if (value === null) return; const edit = obj(value, at);
          ref(edit.mediaId, mediaIds, `${at}.mediaId`); };
        if (pop.cutoutEdit !== undefined) checkEdit(pop.cutoutEdit, `${path}.${key}.pops[${i}].cutoutEdit`);
        if (pop.cutoutEdits !== undefined) arr(pop.cutoutEdits, `${path}.${key}.pops[${i}].cutoutEdits`).forEach((edit, j) =>
          checkEdit(edit, `${path}.${key}.pops[${i}].cutoutEdits[${j}]`));
      });
    }
  };
  const timeline = (value: Timeline, base: string) => {
    const ctx: ValidationContext = { obj, arr, unique, num, ref, mediaIds, moduleIds, tracks: value.tracks,
      lane: (v, path, kind) => lane(v, path, kind, value.tracks), time, moduleRef, fxList };
    for (const type of ITEM_ORDER) {
      const list = value[LIST[type]];
      list.forEach((item, i) => ITEM_TYPES[type].validate(item, `${base}${LIST[type]}[${i}]`, ctx));
    }
    const checkAudioFx = (raw: unknown, path: string) => {
      if (raw === undefined) return;
      const list = arr(raw, path); unique(list, path);
      list.forEach((item, i) => {
        const at = `${path}[${i}]`, fx = obj(item, at);
        if (!(String(fx.type) in AUDIO_EFFECTS) && fx.type !== 'duck') fail(`${at}.type`);
        for (const [name, value] of Object.entries(obj(fx.params, `${at}.params`))) finite(value, `${at}.params.${name}`);
        if (fx.enabled !== undefined && typeof fx.enabled !== 'boolean') fail(`${at}.enabled`);
        if (fx.keys !== undefined) for (const [name, rawKeys] of Object.entries(obj(fx.keys, `${at}.keys`))) arr(rawKeys, `${at}.keys.${name}`).forEach((key, j) => { const k = obj(key, `${at}.keys.${name}[${j}]`); id(k.id, `${at}.keys.${name}[${j}].id`); num(k.t, `${at}.keys.${name}[${j}].t`); finite(k.v, `${at}.keys.${name}[${j}].v`); });
        if (fx.timing !== undefined) { const timing = obj(fx.timing, `${at}.timing`); if (timing.kind === 'hits') arr(timing.hits, `${at}.timing.hits`).forEach((h, j) => { const hit = obj(h, `${at}.timing.hits[${j}]`); num(hit.t, `${at}.timing.hits[${j}].t`); num(hit.d, `${at}.timing.hits[${j}].d`); }); else if (timing.kind === 'beat') { num(timing.every, `${at}.timing.every`); num(timing.d, `${at}.timing.d`); } else fail(`${at}.timing.kind`); }
      });
    };
    value.audios.forEach((a, i) => checkAudioFx(a.fx, `${base}audios[${i}].fx`));
    value.clips.forEach((c, i) => checkAudioFx(c.audio?.fx, `${base}clips[${i}].audio.fx`));
    const drive = (effect: unknown, path: string) => {
      const fx = obj(effect, path);
      if (fx.audio === undefined) return;
      const audio = obj(fx.audio, `${path}.audio`);
      for (const [param, raw] of Object.entries(audio)) {
        const d = obj(raw, `${path}.audio.${param}`);
        if (d.from === undefined) continue;
        const from = obj(d.from, `${path}.audio.${param}.from`);
        for (const kind of ['video', 'audio'] as const) if (from[kind] !== undefined) {
          arr(from[kind], `${path}.audio.${param}.from.${kind}`).forEach((source, i) => {
            const at = `${path}.audio.${param}.from.${kind}[${i}]`;
            const sourceId = id(source, at);
            if (!value.tracks[kind].some((t) => t.id === sourceId)) fail(at);
          });
        }
      }
    };
    value.clips.forEach((clip, i) => clip.effects?.forEach((fx, j) => drive(fx, `${base}clips[${i}].effects[${j}]`)));
    value.effects.forEach((fx, i) => { drive(fx, `${base}effects[${i}]`); fx.stack?.forEach((sub, j) => drive(sub, `${base}effects[${i}].stack[${j}]`)); });
    value.anims.forEach((anim, i) => anim.layers.forEach((layer, j) => layer.effects?.forEach((fx, k) => drive(fx, `${base}anims[${i}].layers[${j}].effects[${k}]`))));
  };
  media.forEach((x, i) => { const path = `media[${i}]`, v = obj(x, path); str(v.name, `${path}.name`); if (!['image', 'video', 'audio'].includes(String(v.kind))) fail(`${path}.kind`); time(v, path, ['width', 'height', 'duration']); for (const field of ['peaks', 'peaksPerSec', 'thumb']) if (field in v) fail(`${path}.${field}`); });
  modules.forEach((x, i) => { const path = `modules[${i}]`, v = obj(x, path); str(v.name, `${path}.name`); str(v.code, `${path}.code`); if (!['effect', 'transition', 'remap'].includes(String(v.kind))) fail(`${path}.kind`); });
  timeline({ clips, effects, audios, anims, tracks } as unknown as Timeline, '');
  markers.forEach((x, i) => { const v = obj(x, `markers[${i}]`); num(v.t, `markers[${i}].t`); str(v.name, `markers[${i}].name`); });
  if (p.format !== undefined) { const f = obj(p.format, 'format'); num(f.w, 'format.w'); num(f.h, 'format.h'); }
  if (p.autoEdit !== undefined) {
    const ae = obj(p.autoEdit, 'autoEdit'); if (ae.pick !== undefined && ae.pick !== 'all' && ae.pick !== 'list') fail('autoEdit.pick');
    const validateFocuses = (seg: Record<string, unknown>, path: string) => {
      if (seg.focuses === undefined) return;
      arr(seg.focuses, `${path}.focuses`).forEach((entry, index) => {
        const at = `${path}.focuses[${index}]`, point = obj(entry, at);
        const t = num(point.t, `${at}.t`), x = num(point.x, `${at}.x`), y = num(point.y, `${at}.y`);
        const w = num(point.w, `${at}.w`), h = num(point.h, `${at}.h`);
        if (t < 0 || t > Number(seg.b) - Number(seg.a) + .001 || w <= 0 || h <= 0 ||
          x - w / 2 < -.000001 || y - h / 2 < -.000001 || x + w / 2 > 1.000001 || y + h / 2 > 1.000001) fail(at);
      });
    };
    const segs = ae.segs === undefined ? [] : arr(ae.segs, 'autoEdit.segs'); unique(segs, 'autoEdit.segs');
    segs.forEach((x, i) => { const path = `autoEdit.segs[${i}]`, v = obj(x, path); ref(v.mediaId, mediaIds, `${path}.mediaId`); time(v, path, ['a', 'b']); validateFocuses(v, path); });
    if (ae.mediaSets !== undefined) {
      const sets = arr(ae.mediaSets, 'autoEdit.mediaSets'); unique(sets, 'autoEdit.mediaSets');
      sets.forEach((x, i) => {
        const path = `autoEdit.mediaSets[${i}]`, ms = obj(x, path);
        str(ms.name, `${path}.name`);
        if (ms.pick !== 'all' && ms.pick !== 'list') fail(`${path}.pick`);
        const msSegs = arr(ms.segs, `${path}.segs`); unique(msSegs, `${path}.segs`);
        msSegs.forEach((g, j) => { const sp = `${path}.segs[${j}]`, v = obj(g, sp); ref(v.mediaId, mediaIds, `${sp}.mediaId`); time(v, sp, ['a', 'b']); validateFocuses(v, sp); });
      });
    }
    if (ae.defaultMediaSetId !== undefined) id(ae.defaultMediaSetId, 'autoEdit.defaultMediaSetId');
    if (ae.defaultMediaSetName !== undefined) str(ae.defaultMediaSetName, 'autoEdit.defaultMediaSetName');
    if (ae.lead != null) { const lead = obj(ae.lead, 'autoEdit.lead'); arr(lead.emb, 'autoEdit.lead.emb').forEach((x, i) => finite(x, `autoEdit.lead.emb[${i}]`)); str(lead.thumb, 'autoEdit.lead.thumb'); }
    validateSong(ae.song, 'autoEdit.song');
    if (ae.lastTake != null) id(obj(ae.lastTake, 'autoEdit.lastTake').id, 'autoEdit.lastTake.id');
    const takes = ae.takes === undefined ? [] : arr(ae.takes, 'autoEdit.takes'); unique(takes, 'autoEdit.takes');
    takes.forEach((x, i) => { const path = `autoEdit.takes[${i}]`, t = obj(x, path); str(t.name, `${path}.name`); num(t.duration, `${path}.duration`);
      const tt = obj(t.tracks, `${path}.tracks`); for (const kind of ['video', 'fx', 'audio']) arr(tt[kind], `${path}.tracks.${kind}`).forEach((v, j) => id(obj(v, `${path}.tracks.${kind}[${j}]`).id, `${path}.tracks.${kind}[${j}].id`));
      const cs = arr(t.clips, `${path}.clips`), es = arr(t.effects, `${path}.effects`), as = arr(t.audios, `${path}.audios`), ans = arr(t.anims, `${path}.anims`);
      for (const [kind, list] of Object.entries({ clips: cs, effects: es, audios: as, anims: ans })) unique(list, `${path}.${kind}`);
      timeline({ clips: cs, effects: es, audios: as, anims: ans, tracks: tt } as unknown as Timeline, `${path}.`);
      validateSong(t.song, `${path}.song`);
      if (t.sets !== undefined) {
        const sets = obj(t.sets, `${path}.sets`);
        if (sets.pick !== 'all' && sets.pick !== 'list') fail(`${path}.sets.pick`);
        const ownSegs = arr(sets.segs, `${path}.sets.segs`); unique(ownSegs, `${path}.sets.segs`);
        ownSegs.forEach((g, j) => { const sp = `${path}.sets.segs[${j}]`, v = obj(g, sp); ref(v.mediaId, mediaIds, `${sp}.mediaId`); time(v, sp, ['a', 'b']); validateFocuses(v, sp); });
        if (sets.mediaSets !== undefined) {
          const ownMediaSets = arr(sets.mediaSets, `${path}.sets.mediaSets`); unique(ownMediaSets, `${path}.sets.mediaSets`);
          ownMediaSets.forEach((g, j) => { const sp = `${path}.sets.mediaSets[${j}]`, v = obj(g, sp);
            str(v.name, `${sp}.name`); if (v.pick !== 'all' && v.pick !== 'list') fail(`${sp}.pick`);
            const list = arr(v.segs, `${sp}.segs`); unique(list, `${sp}.segs`);
            list.forEach((entry, k) => { const ep = `${sp}.segs[${k}]`, seg = obj(entry, ep); ref(seg.mediaId, mediaIds, `${ep}.mediaId`); time(seg, ep, ['a', 'b']); validateFocuses(seg, ep); });
          });
        }
        if (sets.defaultMediaSetId !== undefined) id(sets.defaultMediaSetId, `${path}.sets.defaultMediaSetId`);
        if (sets.defaultMediaSetName !== undefined) str(sets.defaultMediaSetName, `${path}.sets.defaultMediaSetName`);
        if (sets.pools !== undefined) {
          const pools = arr(sets.pools, `${path}.sets.pools`); unique(pools, `${path}.sets.pools`);
          pools.forEach((entry, j) => { const pp = `${path}.sets.pools[${j}]`, pool = obj(entry, pp);
            str(pool.name, `${pp}.name`); if (!['tr', 'speed', 'pop'].includes(String(pool.kind))) fail(`${pp}.kind`);
            obj(pool.w, `${pp}.w`);
          });
        }
        if (sets.defaultPools !== undefined) obj(sets.defaultPools, `${path}.sets.defaultPools`);
      }
    });
  }
  return input as ValidProject;
}
