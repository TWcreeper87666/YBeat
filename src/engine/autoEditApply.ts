/**
 * 自動剪輯的套用端：選的歌（放在時間軸最後面）→ 分析 → planEdit → 換成秒數 → Proposal（add_items，一步復原）。
 * 計畫本身（拍號）由 autoEdit.ts 產生；這裡只負責拍號 ↔ 時間軸秒數、片段 / 特效方塊的細節。
 */
import { peaksOf, peaksPerSecOf } from './mediaCache';
import { animTemplate, type AnimItem } from './animation';
import { comboItem, isCombo } from './animCombos';
import { usedImageSlots } from './animPlace';
import { makeClip, projectDuration, uid, useStore, type AudioClip, type Clip, type FxItem, type Media } from '../store';
import { mediaBeats, type Beat } from './beats';
import { getAudioBuffer } from './audio';
import { mixToMono } from './audioSamples';
import { audioLocalTime, audioSourceEnd } from './audioFx';
import { analyzeMusic, bandEnvelopes, type Bands, type MusicInfo } from './musicAnalysis';
import { DEFAULT_OPTIONS, planEdit, popSlots, type AnimPresetMeta, type EditPlan, type PlanInput, type PlanMedia, type PlanOptions, type PlanZone, type Recipe, type RuleOpt, type FxRule } from './autoEdit';
import { loadAnalysis, saveAnalysis } from './analysisStore';
import { aeFootage, aeSong, allAeFootage, footage, jointCutout, lastTake, mediaSetFootage, resolveMediaSet, resolvePool, poolWeights, trWeight, songClip, songKey, songMedia, useAutoEdit, setsForNewTake, type AeBoard, type AeSong, type AeZone, type AutoEditSettings, type Footage } from './autoEditSettings';
import { defaultJoint, filledZone, zoneSeeds, zoneTemplate } from './aeBlocks';
import { $t, displayName } from '../i18n';
import { create } from 'zustand';
import { sampleAll, type Sampled } from './mediaSampler';
import { shapeMusic } from './energyShape';
import { keepFace, LOOSE_MAX, LOOSE_MIN, popFraming, scoreMatte, traceMatte, type AutoAnimVariant, type PopVariant } from './subjectPop';
import { DEFAULT_MASK } from './mask';
import { CLIP_MASK_ID } from '../modules/extra';
import { beatTimeF } from './speedRamp';
import { speedOptionIds } from './beatRemap';
import { CURVE_ID, curveToKeys, parseCurve } from './remapCurve';
import { ensureMatte, matteAt, MATTE_SIZE, useMatte } from './matte';
import { editedMatte, type CutoutFix } from './cutoutEdit';
import { directMedia, directorShots } from '../ai/director';
import { countdown } from '../ai/gemini';
import { bestFace, freeRoom, peopleScore, type FaceBox } from './mediaAnalysis';
import { confidentLead, findLead, followableLead, guessLead, isLead, leadInfo, leadShare, pickedLead, refineLead, type Lead } from './faceLead';
import { padBox } from './faceTrack';
import { buildTake, putTake, takeById } from './takes';
import { aiErrorText, toAiError, useAiSettings } from '../ai/assistant';
export { useAutoEdit, type AutoEditSettings };
import { fxGroup, intensityParams, transitionOpt } from './autoEditPools';
import { fxCombo, usePrefs } from '../prefs';
import { newKey } from './keyframes';
import { cropClip, cropWindow, fitSize, intoCrop, outOfCrop, type Crop } from './transform';
import { isHitFx, parseDuration } from './params';
import { snapFrame } from './rulerTicks';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { beatLead } from '../ui/beatGrid';
import type { FxTrigger } from './trigger';

type S = ReturnType<typeof useStore.getState>;

export { aeFootage, aeSong, footage, songMedia, type Footage };

export interface MusicSource {
  audio: AudioClip;
  media: Media;
  /** 片段範圍內的節拍（素材秒數） */
  beats: Beat[];
  /** 第 i 拍在時間軸上的秒數；0 = 片段開頭、beats.length = 片段結尾 */
  time: (i: number) => number;
}

/** 音樂片段的節拍（clip = 時間軸上的片段 id，或還沒放上去的片段） */
export function musicSource(s: S, clip: string | AudioClip): MusicSource | null {
  const audio = typeof clip === 'string' ? s.audios.find((a) => a.id === clip) : clip;
  const media = audio && s.media.find((m) => m.id === audio.mediaId);
  const info = mediaBeats(media);
  if (!audio || !media || !info) return null;
  const end = audioSourceEnd(audio);
  const beats = info.beats.filter((b) => b.t >= audio.in - 1e-6 && b.t < end);
  if (beats.length < 8) return null;
  const lead = beatLead();
  const t0 = audio.start, t1 = audio.start + audio.duration;
  const raw = beats.map((b, i) => (i === 0 ? t0 : snapFrame(audio.start + audioLocalTime(audio, b.t) - lead)));
  // 保證遞增（對齊格線後可能撞在一起）
  for (let i = 1; i < raw.length; i++) raw[i] = Math.max(raw[i], raw[i - 1] + 1 / 60);
  const whole = (i: number) => (i <= 0 ? t0 : i >= raw.length ? t1 : Math.min(raw[i], t1));
  // 拍號可以是小數（切點、分段頭尾不在拍上）：照前後兩拍內插
  const time = (i: number) => {
    const k = Math.floor(i);
    return k === i ? whole(i) : whole(k) + (whole(k + 1) - whole(k)) * (i - k);
  };
  return { audio, media, beats, time };
}

const bandCache = new WeakMap<AudioBuffer, Bands>();
async function bandsOf(m: Media): Promise<Bands | undefined> {
  const buf = await getAudioBuffer(m.url).catch(() => null);
  if (!buf) return undefined;
  let b = bandCache.get(buf);
  if (!b) {
    const mono = mixToMono(buf);
    b = bandEnvelopes(mono, buf.sampleRate);
    bandCache.set(buf, b);
  }
  return b;
}

const musicCache = new Map<string, MusicInfo>();
/** 音樂分析的快取鍵（同一首歌、同一段範圍 = 同一份分析） */
export const musicKey = (src: MusicSource) => `${src.media.id}:${src.beats[0].t}:${src.beats.length}`;
/** 歌還沒放上時間軸時的節拍（面板、AI 工具看分析用；時間 0 開始） */
export const songSource = (s: S, song: AeSong) => musicSource(s, songClip(song, 0, 'song'));
export async function analyzeSource(src: MusicSource): Promise<MusicInfo> {
  const key = musicKey(src);
  const shown = `${src.audio.mediaId}:${src.audio.in}:${src.audio.duration}`;
  const hit = musicCache.get(key) ?? await loadAnalysis<MusicInfo>('music', key);
  if (hit) {
    musicCache.set(key, hit);
    if (useAutoEdit.getState().analysis?.info !== hit) useAutoEdit.getState().set({ analysis: { key: shown, info: hit } });
    return hit;
  }
  const bands = await bandsOf(src.media);
  const info = analyzeMusic(src.beats, peaksOf(src.media) ?? [], peaksPerSecOf(src.media), bands);
  musicCache.set(key, info);
  void saveAnalysis('music', key, info);
  useAutoEdit.getState().set({ analysis: { key: shown, info } });
  return info;
}

export function planFor(src: MusicSource, music: MusicInfo, media: Media[], recipe: Recipe, seed: number, options: PlanOptions = DEFAULT_OPTIONS, range?: [number, number], extra?: Map<string, Partial<PlanMedia>>, board?: PlanInput['board'], seeds?: EditPlan['seeds']): EditPlan {
  const n = src.beats.length;
  const pm: PlanMedia[] = media.map((m) => {
    const x = extra?.get(m.id);
    // 影片的一格（主體跳出用）：編排時當成圖片
    const video = m.kind === 'video' && !x?.popOnly;
    return { ...x, id: m.id, kind: video ? 'video' : 'image', duration: video ? m.duration : Infinity,
      focuses: (m as Footage).focuses };
  });
  return planEdit({ beats: src.beats.map((b, i) => ({ t: src.time(i), down: b.down })), music, media: pm, recipe, seed, seeds, options, range: range ?? [0, n], board });
}

/** 最近幾次主體跳出的種類（跨「再一版」輪流用；重新整理就清掉） */
let recentPops: AutoAnimVariant[] = [];
/** 最近幾版主體跳出用過的素材（主體、揭露畫面）和影片格（原素材 + 秒數） */
let recentPopMedia: string[] = [];
let recentPopFrames: { src: string; t: number }[] = [];
const RECENT_POPS = 30;

/**
 * 自動分段（歌沒有自己的分段時）：開場（第一段）鏡頭長、轉場和特效少（暗角這類常駐的氛圍照樣有）；高潮段（沒有 drop 就用能量跳起來的那段）切得密、轉場和特效多。
 * 數字跟著目前的風格算（換風格就跟著變）
 */
export function autoZones(beats: { t: number }[], end: number, music: MusicInfo, p: Recipe, peaks: number[] = []): AeZone[] {
  const secs = music.sections;
  if (!beats.length) return [];
  const tOf = (b: number) => (b >= beats.length ? end : beats[Math.max(0, b)].t);
  const st = useAutoEdit.getState();
  const sections = secs.length ? secs : [{ b0: 0, b1: beats.length, kind: 'body' as const }];
  return sections.filter((x) => x.b1 > x.b0).map((x) => {
    const level: 0 | 1 | 2 = x.kind === 'drop' || peaks.some((b) => b >= x.b0 && b < x.b1) ? 2 : x.kind === 'intro' ? 0 : 1;
    return { id: `auto:${x.b0}`, t0: tOf(x.b0), t1: tOf(x.b1),
      ...zoneTemplate({ ...st, params: p }, level), seeds: zoneSeeds(`${x.b0}:${x.b1}:${st.recipe}:${songKey({ mediaId: st.song?.mediaId ?? '', a: 0, b: end })}`) };
  });
}

/** 這首歌的分段：自己的（auto = false），或沒有時照段落自動分的 */
export function songZones(song: AeSong, beats: { t: number }[], music: MusicInfo | null, p: Recipe): { auto: boolean; list: AeZone[] } {
  if (song.zones) return { auto: false, list: song.zones };
  if (!music) return { auto: true, list: [] };
  // 沒有 drop 段落時，用能量跳起來的地方（主體跳出的候選位置）當高潮
  const { drops, rises } = popSlots(music, 0, beats.length);
  return { auto: true, list: autoZones(beats, song.b, music, p, [...drops, ...rises].sort((a, b) => a - b)) };
}

/** 面板目前看到的分段（給 editZones、AI 工具用） */
export function currentZones(s: S = useStore.getState(), st: AutoEditSettings = useAutoEdit.getState()): { auto: boolean; list: AeZone[] } {
  const song = aeSong(s, st);
  if (!song) return { auto: true, list: [] };
  const src = songSource(s, song);
  const music = src && st.analysis?.key === songKey(song) ? shapeMusic(st.analysis.info, st.shape) : null;
  return songZones(song, src?.beats ?? [], music, st.params);
}

lastTake.zones = () => currentZones();

/** 分段改回自動 */
export function resetZones() {
  const st = useAutoEdit.getState();
  const song = aeSong(useStore.getState(), st);
  if (!song?.zones) return;
  const { zones: _z, ...rest } = song;
  st.set({ song: rest });
}

/** 改分段（歌的秒數）：還是自動的話先把自動分的當成自己的；頭尾夾在歌的範圍內、照開頭排序；太短的丟掉；改完是空的 = 不分段 */
export function editZones(fn: (list: AeZone[]) => AeZone[]) {
  const st = useAutoEdit.getState();
  const song = aeSong(useStore.getState(), st);
  if (!song) return;
  const r3 = (t: number) => Math.round(t * 1000) / 1000;
  const prev = currentZones(useStore.getState(), st).list;
  const next = fn(prev)
    .map((z) => ({ ...z, t0: r3(Math.max(song.a, Math.min(song.b, z.t0))), t1: r3(Math.max(song.a, Math.min(song.b, z.t1))) }))
    .filter((z) => z.t1 - z.t0 > 0.05)
    .sort((a, b) => a.t0 - b.t0);
  // 入口鎖記的是交界序號：跟著原本那個分段的開頭走，交界消失就一起拿掉
  const lockedEntrances = song.lockedEntrances?.map((i) => next.findIndex((z) => z.id === prev[i]?.id)).filter((i) => i > 0);
  const { lockedEntrances: _l, ...rest } = song;
  st.set({ song: { ...rest, zones: next, ...(lockedEntrances?.length ? { lockedEntrances } : {}) } });
}

/** 放進一個新的分段：蓋到的舊分段截掉（整個被蓋住的刪掉、被切成兩半的留兩段） */
export function carveZones(list: AeZone[], z: AeZone): AeZone[] {
  const out: AeZone[] = [];
  for (const o of list) {
    if (o.id === z.id) continue;
    if (o.t1 <= z.t0 || o.t0 >= z.t1) { out.push(o); continue; }
    if (o.t0 < z.t0) out.push({ ...o, t1: z.t0 });
    if (o.t1 > z.t1) out.push({ ...o, id: o.t0 < z.t0 ? uid() : o.id, t0: z.t1 });
  }
  return [...out, z].sort((a, b) => a.t0 - b.t0);
}

/**
 * 鎖住的項目（時間軸秒數）→ 新的一版要空出來的拍號範圍：頭往前取到最近的拍、尾往後取到最近的拍
 * （新的鏡頭只會停在這之前、從這之後開始，不會疊到鎖住的東西）
 */
export function lockedBeats(src: MusicSource, a: number, b: number): [number, number] {
  const n = src.beats.length;
  let b0 = 0;
  while (b0 < n && src.time(b0 + 1) <= a + 1e-3) b0++;
  let b1 = n;
  while (b1 > b0 + 1 && src.time(b1 - 1) >= b - 1e-3) b1--;
  return [b0, b1];
}

/** 時間範圍 → 拍號範圍（頭尾各取範圍內最近的一拍；範圍蓋到片段頭尾就用片段頭尾） */
export function beatRange(src: MusicSource, a: number, b: number): [number, number] | null {
  const n = src.beats.length;
  let b0 = 0;
  while (b0 < n && src.time(b0) < a - 1e-6) b0++;
  let b1 = n;
  while (b1 > b0 && src.time(b1) > b + 1e-6) b1--;
  return b1 - b0 >= 1 ? [b0, b1] : null;
}

/** 計畫 → 片段與特效方塊（時間軸秒數） */
/** 隱藏的軌道（列名的眼睛）：照樣編排，只是不放進這一版 */
export interface PlanHide { lanes?: Set<number>; pops?: boolean; speed?: boolean }
/** 目前設定裡關掉（隱藏）的特效層 / 跳出 / 變速 */
export function planHide(st: AutoEditSettings): PlanHide {
  return { lanes: new Set(st.rules.flatMap((r, i) => r.on ? [] : [i])), pops: !st.popOn, speed: !st.speedOn };
}

export function planItems(plan: EditPlan, src: MusicSource, s: S, feet: Footage[] = [], hide: PlanHide = {}): { clips: Clip[]; effects: FxItem[]; anims: AnimItem[] } {
  const T = src.time;
  const videoTrackId = uid(), popTrackId = uid();
  const fxTrackIds = new Map<number, string>();
  const fxTrackId = (index: number) => {
    if (!fxTrackIds.has(index)) fxTrackIds.set(index, uid());
    return fxTrackIds.get(index)!;
  };
  // 指定片段是虛擬素材（見 aeFootage）：長度 = 片段長度，放上時間軸時換回原素材、入點加上片段起點
  const mediaOf = new Map<string, Footage>([...s.media.map((m) => [m.id, m] as const), ...feet.map((m) => [m.id, m] as const)]);
  const lin = [0, 0, 1, 1] as [number, number, number, number];
  const clips: Clip[] = [];
  const pops = hide.pops ? [] : plan.pops ?? [];
  // 主體跳出揭露的那一拍（推近要跟去背的主體對齊，見下面）
  const reveal = new Set(pops.map((p) => p.b1));
  for (const sh of plan.shots) {
    const m = mediaOf.get(sh.mediaId);
    const start = T(sh.b0);
    const duration = T(sh.b1) - start;
    if (!m || duration < 1 / 60) continue;
    let inn = 0;
    if (m.kind === 'video') inn = Math.max(0, Math.min(sh.in, m.duration - duration));
    // 變速：素材時間曲線（相對 in）；整條曲線都要在素材範圍內，不然改回常速
    const sp = m.kind === 'video' && sh.speed && !hide.speed && sh.in + sh.speed.sourceMin >= -1e-6 && sh.in + sh.speed.sourceMax <= m.duration - 0.02 + 1e-6 ? sh.speed : null;
    if (sp) inn = sh.in;
    const c = makeClip({ mediaId: m.srcId ?? m.id, trackId: videoTrackId, start, duration, in: inn + (m.from ?? 0), audio: m.hasAudio ? { volume: 0, fadeIn: 0, fadeOut: 0 } : undefined });
    // 有主角：從主角的臉開始追（框選目標），不會跟到同框的別人
    // 有裁切：分析結果是框內座標，追蹤用的框要換回整個畫面
    let anchor = sh.focus ?? sh.anchor;
    if (anchor && m.crop) anchor = outOfCrop(anchor, m.crop);
    // 鏡頭裡沒有主角：從這個鏡頭中間最大的那張臉開始追（一般的臉部追蹤是整支影片挑一個人，這段可能是別人；有裁切時還可能在框外）
    if (!anchor && sh.face) {
      const cd = m.crop ? cropDims(m, m.crop) : m;
      const f = sh.faceAnchor ?? { ...sh.face, t: m.kind === 'video' ? sh.in + (sp ? (sp.sourceMin + sp.sourceMax) / 2 : duration / 2) : 0 };
      const box = { t: f.t, x: f.x, y: f.y, h: f.h, w: f.w ?? (f.h * (cd.height || 9)) / (cd.width || 16) };
      anchor = m.crop ? outOfCrop(box, m.crop) : box;
    }
    if (anchor) c.subject = { kind: 'box', anchors: [{ t: +(anchor.t + (m.kind === 'video' ? m.from ?? 0 : 0)).toFixed(4), box: padBox(anchor) }] };
    if (sh.face && sh.push) {
      const dims = m.crop ? cropDims(m, m.crop) : m, aspect = s.format.w / s.format.h;
      // 有追蹤目標：跟隨鏡頭（片段的位置跟著目標走，比例不同時被切掉的部分也跟得過去）+ 縮放從寬推近；
      // 揭露拍要跟主體跳出對齊，照舊寫成關鍵影格
      // 都用參數（開頭縮放 + 推近倍數），不寫關鍵影格，之後要改只改一個數字
      if (c.subject && !reveal.has(sh.b0)) {
        const [z0, z1] = pushZoom(sh.face, fitSize(true, (dims.width || 1) / (dims.height || 1), aspect)[1]);
        c.transform = { ...c.transform, scaleX: z0, scaleY: z0 };
        c.followCam = { edge: true, smooth: 0.3, push: +(z1 / z0).toFixed(3) };
      } else c.keys = facePush(sh.face, dims, aspect, duration);
    }
    if (sh.focus && c.subject && !c.followCam && !sh.face) c.followCam = { edge: true, smooth: 0.3 };
    if (sp) {
      if (sp.moduleId) {
        const mod = s.modules.find((x) => x.id === sp.moduleId);
        const curve = mod ? parseCurve(mod.code) : null;
        if (curve) {
          const k = sp.boost && sp.boost > 1 ? sp.boost : 1;
          let keys = curveToKeys(curve, duration);
          if (k > 1) keys = keys.map((pt) => ({ ...pt, v: pt.v * k }));
          c.remap = { moduleId: CURVE_ID, params: {}, keys };
        } else {
          c.remap = { moduleId: sp.moduleId, params: { ...(sp.params ?? {}) } };
          if (sp.boost && sp.boost > 1) c.rate = sp.boost;
        }
      } else if (sp.variant) {
        const n = sh.b1 - sh.b0;
        const origin = sh.b0 - Math.floor(sh.b0);
        const boundaries: number[] = [];
        for (let b = Math.floor(sh.b0) + 1; b < sh.b1 - 1e-8; b++) boundaries.push(beatTimeF(T, b) - start);
        c.remap = { moduleId: 'remap-beat', params: {}, beat: {
          variant: sp.variant, intensity: sp.intensity ?? 0.5,
          beatTimes: [0, ...boundaries, duration],
          ...(!origin && Number.isInteger(n) ? {} : { spanBeats: n, beatOrigin: origin }),
          ...(sp.hitBeat === undefined ? {} : { hitBeat: sp.hitBeat - sh.b0 }),
          ...(sp.boost === undefined ? {} : { boost: sp.boost }),
        } };
      }
    }
    if (sh.motion) {
      const { from: a, to: b } = sh.motion;
      c.keys = {
        scaleX: [newKey(0, a.scale, lin), newKey(duration, b.scale, lin)],
        scaleY: [newKey(0, a.scale, lin), newKey(duration, b.scale, lin)],
        x: [newKey(0, a.x, lin), newKey(duration, b.x, lin)],
        y: [newKey(0, a.y, lin), newKey(duration, b.y, lin)],
      };
    }
    // 裁切：框內整個放進畫面（比例跟輸出不同就留邊，框外用片段遮罩擋掉）；推近 / 運鏡是對框內畫面做的，一起換算
    if (m.crop) {
      const src = (m.width || 16) / (m.height || 9), frame = s.format.w / s.format.h;
      c.fit = 'cover';
      Object.assign(c, cropClip(c, m.crop, src, frame, false));
      const win = cropWindow(m.crop, src, frame);
      if (win.w < 0.999 || win.h < 0.999) {
        c.effects = [...(c.effects ?? []), {
          id: uid(), moduleId: CLIP_MASK_ID, params: {}, base: true,
          mask: { ...DEFAULT_MASK, shape: 'rect', invert: false, x: 0, y: 0, w: win.w, h: win.h, feather: 0, rotation: 0 },
        }];
      }
    }
    const prev = clips[clips.length - 1];
    if (sh.transition && prev && Math.abs(prev.start + prev.duration - start) < 1e-6) {
      const beat = T(sh.b0 + 1) - start;
      const d = Math.min(sh.transition.beats * beat, prev.duration, duration);
      if (d >= 1 / 30) c.transitionIn = { moduleId: sh.transition.moduleId, params: {}, duration: d };
    }
    clips.push(c);
  }
  // 主體跳出：揭露拍的完整圖要跟去背的主體對齊（縮放 1、置中開始），推近 / 拉遠改成從原尺寸推近
  for (const c of clips) {
    const b = plan.shots.find((sh) => Math.abs(T(sh.b0) - c.start) < 1e-6)?.b0;
    if (b === undefined || !reveal.has(b) || !c.keys.scaleX) continue;
    // 放大那一端的縮放與位移（拉遠 = 開頭那一端）
    const i = c.keys.scaleX[0].v >= c.keys.scaleX[c.keys.scaleX.length - 1].v ? 0 : c.keys.scaleX.length - 1;
    const to = c.keys.scaleX[i].v, tx = c.keys.x?.[i]?.v ?? 0, ty = c.keys.y?.[i]?.v ?? 0;
    const end = c.duration;
    c.keys = {
      scaleX: [newKey(0, 1, lin), newKey(end, to, lin)], scaleY: [newKey(0, 1, lin), newKey(end, to, lin)],
      x: [newKey(0, 0, lin), newKey(end, tx, lin)], y: [newKey(0, 0, lin), newKey(end, ty, lin)],
    };
    c.transitionIn = null;
  }
  // 每次主體跳出 = 一個動畫（放在鏡頭上面一層）；動畫 + 底下的鏡頭 + 揭露的那一個鏡頭是一個群組：一起選、一起鎖住
  const anims: AnimItem[] = [];
  /** 自動剪輯用的素材（指定片段 / 影片的一格）→ 真正的素材 + 那一格的秒數 */
  const real = (id: string | undefined) => {
    const m = id ? mediaOf.get(id) : undefined;
    return m ? { mediaId: m.srcId ?? m.id, sourceTime: m.kind === 'video' ? m.from ?? 0 : 0 } : null;
  };
  for (const p of pops) {
    const group = uid();
    const t0 = T(p.b0), t1 = T(p.b1);
    for (const c of clips) if (!c.group && c.start < t1 + 1e-6 && c.start + c.duration > t0 + 1e-6) c.group = group;
    const beats = p.b1 - p.b0;
    const beatTimes = Array.from({ length: Math.floor(beats) + 1 }, (_, i) => T(p.b0 + i) - t0);
    // 屬性面板改過：照改過的內容放（關鍵影格是拍，拖長度照樣對得上）
    if (p.edit) {
      anims.push({ ...structuredClone(p.edit), id: uid(), start: t0, duration: t1 - t0, trackId: popTrackId, group, beatTimes });
      continue;
    }
    const subj = real(p.mediaId), rev = real(p.revealMediaId);
    const extras = (p.extraMediaIds ?? []).map((id) => real(id)).filter((x): x is NonNullable<typeof x> => !!x);
    if (isCombo(p.variant)) {
      if (!subj) continue;
      const a = comboItem(p.variant, {
        id: uid(), start: t0, duration: t1 - t0, trackId: popTrackId,
        under: subj, next: rev ?? undefined, center: { cx: p.cx, cy: p.cy },
      });
      const subjPool = [subj, ...extras];
      let subjIdx = 0;
      anims.push({
        ...a, group, beatTimes,
        slots: a.slots.map((sl) => {
          if (sl.role === 'reveal') return rev ? { ...sl, mediaId: rev.mediaId, sourceTime: rev.sourceTime } : sl;
          if (sl.role === 'subject') {
            const picked = subjPool[subjIdx % subjPool.length];
            subjIdx++;
            const withTime = { ...sl, mediaId: picked.mediaId, sourceTime: picked.sourceTime };
            const edit = p.cutoutEdits?.[subjIdx - 1] ?? (subjIdx === 1 ? p.cutoutEdit : undefined);
            return edit && sl.cutout && withTime.mediaId === edit.mediaId
              ? { ...withTime, cutout: { ...sl.cutout, edit } }
              : withTime;
          }
          if (!sl.mediaId) return sl;
          const withTime = { ...sl, sourceTime: subj.sourceTime };
          return p.cutoutEdit && sl.cutout && withTime.mediaId === p.cutoutEdit.mediaId
            ? { ...withTime, cutout: { ...sl.cutout, edit: p.cutoutEdit } }
            : withTime;
        }),
      });
      continue;
    }
    if (p.variant.startsWith('my:')) {
      const preset = usePrefs.getState().animPresets.find((x) => `my:${x.id}` === p.variant);
      if (!preset) continue;
      const cloned = structuredClone(preset.item);
      const subjPool = subj ? [subj, ...extras] : [];
      let subjIdx = 0;
      const slots = cloned.slots.map((sl) => {
        if (sl.role === 'other') return sl;
        if (sl.role === 'subject' && sl.cutout?.mode === 'off') return sl;
        const hasOwn = !!sl.mediaId && mediaOf.has(sl.mediaId);
        if (sl.role === 'subject' && subjPool.length) {
          const picked = subjPool[subjIdx % subjPool.length];
          const edit = p.cutoutEdits?.[subjIdx] ?? (subjIdx === 0 ? p.cutoutEdit : undefined);
          const preserveOwn = !!sl.mediaId && mediaOf.has(sl.mediaId) && !p.subjectOverrides?.[subjIdx];
          subjIdx++;
          if (preserveOwn) return sl;
          return { ...sl, mediaId: picked.mediaId, sourceTime: picked.sourceTime,
            ...(edit && sl.cutout && picked.mediaId === edit.mediaId ? { cutout: { ...sl.cutout, edit } } : {}) };
        }
        if (hasOwn) {
          return p.cutoutEdit && sl.cutout && sl.mediaId === p.cutoutEdit.mediaId
            ? { ...sl, cutout: { ...sl.cutout, edit: p.cutoutEdit } }
            : sl;
        }
        if (sl.role === 'reveal') return rev ? { ...sl, mediaId: rev.mediaId, sourceTime: rev.sourceTime } : { ...sl, mediaId: null };
        if (subj) return { ...sl, mediaId: subj.mediaId, sourceTime: subj.sourceTime };
        return { ...sl, mediaId: null };
      });
      anims.push({
        ...cloned,
        id: uid(), start: t0, duration: t1 - t0, trackId: popTrackId, group,
        take: undefined, locked: undefined, link: undefined,
        beatTimes,
        slots,
      });
      continue;
    }
    if (!subj) continue;
    const a = animTemplate(p.variant as PopVariant, { id: uid(), start: t0, duration: t1 - t0, trackId: popTrackId, subject: subj.mediaId, reveal: rev?.mediaId ?? null,
      cx: p.cx, cy: p.cy, side: p.side, text: p.text, outline: p.path, beats });
    anims.push({
      ...a, group,
      beatTimes,
      slots: a.slots.map((sl) => {
        if (sl.role === 'reveal') return rev ? { ...sl, sourceTime: rev.sourceTime } : sl;
        if (!sl.mediaId) return sl;
        const withTime = { ...sl, sourceTime: subj.sourceTime };
        const edit = p.cutoutEdits?.[0] ?? p.cutoutEdit;
        return edit && sl.cutout && sl.mediaId === edit.mediaId
          ? { ...withTime, cutout: { ...sl.cutout, edit } }
          : withTime;
      }),
    });
  }
  const effects: FxItem[] = [];
  // 特效軌：舊的點綴一層、特效層每層一條（層號小的先套用）；不合併（編排的每一塊對到一個特效，屬性面板才改得到）
  for (const o of plan.overlays) {
    if (o.lane !== undefined && hide.lanes?.has(o.lane)) continue;
    const start = T(o.b0);
    let duration = T(o.b1) - start;
    const track = overlayTrack(plan, o.lane, hide);
    const trackId = fxTrackId(track);
    // 屬性面板改過：照改過的內容放（時間照方塊）
    if (o.edit) {
      if (duration >= 1 / 60) effects.push({ ...structuredClone(o.edit), id: uid(), start, duration, trackId });
      continue;
    }
    const trigger: FxTrigger | undefined = o.trigger
      ? { ...o.trigger }
      : o.everyBeat ? { kind: 'beat', every: 1 } : undefined;
    const combo = fxCombo(o.moduleId);
    if (combo) {
      // 我的組合：整組（主特效 + 疊加 + 觸發）放上去；衝擊型只打一下；特效層的觸發蓋過組合自己的
      const fx = structuredClone(combo.fx);
      const main = s.modules.find((x) => x.id === fx.moduleId);
      if (!main) continue;
      if (!trigger && !fx.trigger && isHitFx(main)) duration = Math.min(duration, fx.duration || parseDuration(main.code, 0.5));
      if (duration < 1 / 60) continue;
      effects.push({ ...fx, name: displayName(combo.name), ...(trigger ? { trigger } : {}), stack: fx.stack?.map((x) => ({ ...x, id: uid() })), id: uid(), start, duration, trackId });
      continue;
    }
    const mod = s.modules.find((x) => x.id === o.moduleId);
    if (!mod) continue;
    // 衝擊特效只打一下：方塊長度 = 模組的 @duration（不超過計畫的範圍）
    if (!trigger && isHitFx(mod)) duration = Math.min(duration, parseDuration(mod.code, 0.5));
    if (duration < 1 / 60) continue;
    // 特效層指定的參數訊號：跟音量 / 節拍的只聽音樂那一軌；隨機的每個方塊換一個種子
    const audio = o.drive ? Object.fromEntries(Object.entries(o.drive).map(([k, d]) => [k, d.source === 'random'
      ? { ...d, seed: d.seed ?? Math.floor(Math.random() * 2 ** 31) }
      : { ...d, ...(src.audio && !d.from ? { from: { audio: [src.audio.trackId] } } : {}) }])) : undefined;
    effects.push({ id: uid(), moduleId: o.moduleId, params: { ...(o.params ?? {}) }, start, duration, trackId, ...(trigger ? { trigger } : {}), ...(audio ? { audio } : {}) });
  }
  return { clips, effects, anims };
}

/** 特效層（lane）在那一版裡是第幾條特效軌：看得到的層照層號排（planItems 和屬性面板用同一個算法對應方塊） */
export function overlayTrack(plan: EditPlan, lane: number | undefined, hide: PlanHide = {}): number {
  const lanes = [...new Set(plan.overlays.map((o) => o.lane ?? -1))].filter((l) => !hide.lanes?.has(l)).sort((a, b) => a - b);
  return lanes.indexOf(lane ?? -1);
}

/**
 * 推近到臉上：結束時臉的高度約畫面的 FACE_FILL（縮放 1.12..1.45），臉盡量移到畫面中間（不露黑邊）；
 * 開頭從比較寬的地方開始。座標跟 mediaToFrame 一樣（x 是畫面寬、y 是畫面高的比例）。
 */
const FACE_FILL = 0.28;
/** 裁切後的畫面大小（像素） */
const cropDims = (m: { width: number; height: number }, c: Crop) => ({ width: (m.width || 16) * c.w, height: (m.height || 9) * c.h });

/** 分析結果換到裁切框內的座標（框外的臉丟掉）：之後的主角、推近、錨點都當成只有框內的畫面 */
export function cropSampled(x: Sampled, c: Crop): Sampled {
  type F = { x: number; y: number; h: number; w?: number };
  const list = <T extends F>(l: T[] | null | undefined) => (l ? l.map((f) => intoCrop(f, c)).filter((f): f is T => !!f) : l);
  let info = x.info;
  if (info) {
    const facesAt = info.facesAt?.map((l) => list(l) ?? null);
    const faces = info.faces?.map((f, i) => {
      const at = facesAt?.[i];
      return at ? bestFace(at) : f ? intoCrop(f, c) : null;
    });
    const people = info.people && faces ? info.people.map((_, i) => (faces[i] ? peopleScore([faces[i]!]) : 0)) : info.people;
    info = { ...info, ...(faces ? { faces } : {}), ...(facesAt ? { facesAt } : {}), ...(people ? { people } : {}) };
  }
  const face = x.face ? intoCrop(x.face, c) : x.face;
  return { ...x, info, face, faceList: list(x.faceList) ?? x.faceList, ...(x.people !== undefined && !face ? { people: 0 } : {}) };
}

/** 推近到臉的起點 / 終點縮放（從寬推近；臉越小推越多） */
function pushZoom(f: { h: number }, sh: number) {
  const end = Math.max(1.12, Math.min(1.45, FACE_FILL / Math.max(1e-3, f.h * sh)));
  return [1 + (end - 1) * 0.35, end] as const;
}

/** 推近到臉（沒有追蹤目標、或揭露拍）：縮放和位置直接寫成片段的關鍵影格 */
export function facePush(f: { x: number; y: number; h: number }, m: { width: number; height: number }, aspect: number, duration: number): Clip['keys'] {
  const [sw, sh] = fitSize(true, (m.width || 1) / (m.height || 1), aspect);
  const at = (k: number) => {
    const mx = Math.max(0, (sw * k / aspect - 1) / 2), my = Math.max(0, (sh * k - 1) / 2);
    const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
    return { k, x: clamp(-(f.x - 0.5) * sw * k / aspect, mx), y: clamp(-(f.y - 0.5) * sh * k, my) };
  };
  const [z0, z1] = pushZoom(f, sh);
  const a = at(z0), b = at(z1);
  const lin = [0, 0, 1, 1] as [number, number, number, number];
  return {
    scaleX: [newKey(0, a.k, lin), newKey(duration, b.k, lin)], scaleY: [newKey(0, a.k, lin), newKey(duration, b.k, lin)],
    x: [newKey(0, a.x, lin), newKey(duration, b.x, lin)], y: [newKey(0, a.y, lin), newKey(duration, b.y, lin)],
  };
}

type PopStats = NonNullable<EditPlan['popStats']> & { why: Partial<Record<PopWhy, number>> };
/** 沒有可用主體的原因（最多的那個） */
function popWhyText(why: PopStats['why']): string {
  const top = (Object.entries(why) as [PopWhy, number][]).sort((a, b) => b[1] - a[1])[0];
  if (!top) return $t('沒有可以抽格的影片');
  const n = Object.values(why).reduce((a, b) => a + b, 0);
  const label = { fail: $t('去背失敗'), small: $t('主體太小'), big: $t('主體太大'), off: $t('主體在畫面外'), noFace: $t('沒有臉'), body: $t('只有頭') }[top[0]];
  return $t('{0} 格都不能用：{1}', n, label);
}
/** 圖片能不能做主體跳出（去背後量主體的位置 / 大小）；同一張圖算一次 */
/** why = 不能用的原因：去背失敗 / 主體太小 / 太大 / 在畫面外 / 沒有臉 / 臉的位置沒有連著身體的主體 */
export type PopWhy = 'fail' | 'small' | 'big' | 'off' | 'noFace' | 'body';
type PopInfo = { ok: boolean; loose?: boolean; centered: boolean; cx: number; cy: number; path?: string; why?: PopWhy };
const popCache = new Map<string, PopInfo>();
/**
 * face = 這一格的臉（原圖座標）：去背結果只留臉連著的那一塊（不會框到背景的樹）；
 * null = 分析過、這格沒有臉（不能用）；undefined = 沒分析臉（整個去背結果照用）
 */
async function popInfo(m: Media, s: S, at = 0, face?: FaceBox | null, fix?: CutoutFix[]): Promise<PopInfo> {
  const fixKey = fix?.length ? `|fix:${JSON.stringify(fix)}` : '';
  const key = (m.kind === 'video' ? `${m.id}@${at.toFixed(2)}` : m.id) + `:${m.url}:${useMatte.getState().ver}:${s.format.w}x${s.format.h}:${face ? `${face.x.toFixed(3)},${face.y.toFixed(3)}` : String(face)}${fixKey}`;
  const hit = popCache.get(key);
  if (hit) return hit;
  const done = (out: PopInfo) => {
    if (popCache.size >= 256) popCache.delete(popCache.keys().next().value!);
    popCache.set(key, out);
    return out;
  };
  if (face === null && !fix?.length) return done({ ok: false, centered: false, cx: 0, cy: 0, why: 'noFace' });
  await ensureMatte(m, [m.kind === 'video' ? at : 0]);
  const raw = matteAt(m, m.kind === 'video' ? at : 0);
  const edited = raw && fix?.length ? editedMatte({ data: raw.data, size: MATTE_SIZE }, fix, (m.width || 1) / Math.max(1, m.height || 1)) : undefined;
  const kept = edited ?? (raw && face ? keepFace(raw.data, MATTE_SIZE, face) : raw?.data);
  if (raw && !kept) return done({ ok: false, centered: false, cx: 0, cy: 0, why: 'body' });
  const d = raw && kept ? { data: kept } : null;
  const score = d ? scoreMatte(d.data, edited ? Math.round(Math.sqrt(d.data.length)) : MATTE_SIZE) : null;
  const r = score ? popFraming(score, m.width, m.height, s.format.w, s.format.h) : { ok: false, loose: false, centered: false, cx: 0, cy: 0, area: 0 };
  const manualUsable = !!fix?.length && !!score && score.area >= 0.005;
  const loose = r.loose || manualUsable;
  const why: PopWhy | undefined = loose ? undefined : !score ? 'fail' : score.area < LOOSE_MIN ? 'small' : score.area > LOOSE_MAX ? 'big' : 'off';
  // 輪廓路徑（剪影窗 / 主體挖洞用；只有能用的圖才描）
  const path = loose && d ? traceMatte(d.data, edited ? Math.round(Math.sqrt(d.data.length)) : MATTE_SIZE) : '';
  const out = { ok: r.ok, ...(loose && !r.ok ? { loose: true } : {}), centered: r.centered, cx: r.cx, cy: r.cy, ...(path ? { path } : {}), ...(why ? { why } : {}) };
  return done(out);
}
/** 影片最多挑幾格去背；每支最多幾格；揭露後至少要能接著播幾秒 */
const POP_MAX_FRAMES = 8;
const POP_PER_VIDEO = 2;
const POP_ROOM = 4;

/**
 * 影片裡適合做主體跳出的幾格（素材時間，相對指定片段的起點）：
 * 有主角 → 主角的臉最大的那幾格；有臉 → 臉最大的；都沒有 → 影片 30% 的地方。同一支挑的格子至少隔 5 秒。
 */
export function popFrameCandidates(media: Footage[], extra: Map<string, Partial<PlanMedia>>, rng: () => number = () => 0.5, recent: { src: string; t: number }[] = []): { m: Footage; t: number; face?: FaceBox | null }[] {
  type P = { t: number; h: number; face?: FaceBox | null };
  const out: (P & { m: Footage })[] = [];
  for (const m of media) {
    // 有裁切的片段不拿來做主體跳出（去背、對齊都是看整個畫面）
    if (m.kind !== 'video' || m.crop || m.duration < POP_ROOM + 1 || extra.get(m.id)?.weight === 0) continue;
    const x = extra.get(m.id);
    const ok = (t: number) => t <= m.duration - POP_ROOM && !x?.ban?.some(([a, b]) => t >= a - 0.1 && t <= b + POP_ROOM);
    // 臉的位置：去背結果只留這張臉連著的那一塊
    const pts: P[] = x?.leadPts?.length ? x.leadPts.map((p) => ({ t: p.t, h: p.h, face: { x: p.x, y: p.y, w: p.w, h: p.h } }))
      // 只用真的偵測過的格（info.faces 中間的格是借最近一次偵測的位置，人動了框就不準，去背會剪到沒有頭）
      : x?.info?.facesAt ? x.info.facesAt.flatMap((l, i) => { const f = l && bestFace(l); return f ? [{ t: i * x!.info!.step, h: f.h, face: f }] : []; })
        : (x?.info?.faces ?? []).flatMap((f, i) => (f ? [{ t: i * x!.info!.step, h: f.h, face: f }] : []));
    // 沒有臉：分析過 = 不能用（null），沒分析 = 照舊整個去背結果
    const list: P[] = pts.length ? pts : [{ t: m.duration * 0.3, h: 0, face: x?.info?.faces ? null : undefined }];
    const picked: P[] = [];
    // 臉越大越優先，但加一點隨機；前幾版用過的那幾秒往後排（每一版換不同的格）
    const src = m.srcId ?? m.id;
    const used = (t: number) => recent.some((r) => r.src === src && Math.abs(r.t - ((m.from ?? 0) + t)) < 2);
    const score = new Map(list.map((p) => [p, p.h * (0.6 + 0.8 * rng()) * (used(p.t) ? 0.25 : 1)]));
    for (const p of [...list].sort((a, b) => score.get(b)! - score.get(a)!)) {
      if (picked.length >= POP_PER_VIDEO) break;
      if (ok(p.t) && picked.every((q) => Math.abs(q.t - p.t) >= 5)) picked.push(p);
    }
    for (const p of picked) out.push({ m, ...p, h: score.get(p)! });
  }
  return out.sort((a, b) => b.h - a.h).slice(0, POP_MAX_FRAMES).map(({ m, t, face }) => ({ m, t, ...(face !== undefined ? { face } : {}) }));
}

/** 最多替幾張圖去背（第一次要下載模型、每張要算一下） */
const POP_MAX_IMAGES = 20;

// ───────────── 面板設定 / 執行 ─────────────

/** 特效層 → 編排器的特效層（關掉的 / 模組不見了 = null） */
function ruleOpt({ on, ...r }: FxRule, st: AutoEditSettings, s: S): RuleOpt | null {
  const chance = Math.min(1, r.chance * st.density);
  if (!on || chance <= 0) return null;
  const mod = s.modules.find((m) => m.id === r.moduleId && m.kind === 'effect');
  const combo = mod ? undefined : fxCombo(r.moduleId);
  const main = combo && s.modules.find((m) => m.id === combo.fx.moduleId);
  if (!mod && !main) return null; // 模組 / 組合不見了：這層跳過
  return {
    ...r, chance, group: r.drive ? 'ambient' : fxGroup((mod ?? main)!), hit: isHitFx((mod ?? main)!),
    ...(mod && intensityParams(mod.id, st.intensity) ? { params: intensityParams(mod.id, st.intensity) } : {}),
  };
}

/** 轉場清單（ids = 只用這些、權重都是 1；沒有 = 照權重） */
function transitionOpts(st: AutoEditSettings, s: S, ids?: string[]) {
  return s.modules.filter((m) => m.kind === 'transition' && (ids ? ids.includes(m.id) : trWeight(st.trWeights, m.id) > 0))
    .map((m) => ({ ...transitionOpt(m), weight: ids ? 1 : trWeight(st.trWeights, m.id) }));
}

/**
 * 拍號 → 分段存的秒數（zoneBeat 的反過來）。分段跟自動分段一樣存「歌裡的秒數」= 節拍分析的 beats[].t，
 * 不是時間軸上的秒數（那個有對齊格線 / 提前量，轉回來會差幾格，每改一次就跑一點）
 */
export function zoneTime(b: number, beats: { t: number }[], end: number): number {
  const n = beats.length;
  if (!n) return 0;
  if (b <= 0) return beats[0].t;
  if (b >= n) return end;
  const k = Math.floor(b), a = beats[k].t, z = k + 1 < n ? beats[k + 1].t : end;
  return a + (z - a) * (b - k);
}

/** 歌的秒數 → 拍號（可以是小數：分段的頭尾可以不在拍上；超過最後一拍 = 結尾） */
export function zoneBeat(t: number, beats: { t: number }[], end = Infinity): number {
  const i = beats.findIndex((b) => b.t >= t - 0.002);
  if (i < 0) {
    // 最後一拍到歌的結尾之間（end = 歌的結尾，跟 zoneTime 一樣）
    const n = beats.length, last = beats[n - 1]?.t ?? 0;
    return n && t < end - 0.002 && end > last ? n - 1 + (t - last) / (end - last) : n;
  }
  if (i === 0 || beats[i].t - t <= 0.002) return i;
  const a = beats[i - 1].t, b = beats[i].t;
  return i - 1 + (b > a ? (t - a) / (b - a) : 0);
}

/**
 * 分段 → 編排器的分段 + 分段自己的特效層（span = 那段的拍號）。
 * 分段的特效層接在風格的特效層後面；同一種特效共用一條軌（分段不重疊）
 */
export function zoneOptions(zones: AeZone[] | undefined, beats: { t: number }[], st: AutoEditSettings, s: S, lane0: number, end = Infinity): { zones: PlanZone[]; rules: RuleOpt[] } {
  const out: PlanZone[] = [], rules: RuleOpt[] = [];
  const lanes: string[] = [];
  for (const z of zones ?? []) {
    const b0 = zoneBeat(z.t0, beats, end), b1 = zoneBeat(z.t1, beats, end);
    const root = z.groupId ? zones?.find((candidate) => candidate.id === z.groupId) ?? z : z;
    if (z.unlinked || root.unlinked || b1 - b0 < 0.25) continue;
    const blocks = filledZone(root, zoneTemplate(st));
    const set = resolveMediaSet(st, root.mediaSetId ?? st.defaultMediaSetId);
    const mediaIds = mediaSetFootage(s, set).map((m) => m.id);
    const trPool = resolvePool(st, 'tr', root.poolIds?.tr);
    const trW = poolWeights(st, 'tr', root.poolIds?.tr, blocks.tr.w);
    const star = trW['*'] ?? 0;
    const trPoolIds = trPool ? Object.keys(trPool.w).filter((id) => id !== '*' && trPool.w[id] > 0) : [];
    const trIds = star > 0
      ? (trPoolIds.length ? trPoolIds : s.modules.filter((m) => m.kind === 'transition').map((m) => m.id))
      : Object.keys(trW).filter((id) => id !== '*' && trW[id] > 0);
    const trWeights = star > 0 && trPoolIds.length
      ? transitionOpts(st, s, trIds).map((t) => ({ ...t, weight: (trW[t.id] ?? 0) + star * (trPool!.w[t.id] ?? 0) }))
      : transitionOpts(st, s, trIds).map((t) => ({ ...t, weight: (trW[t.id] ?? 0) + star }));
    const speedPool = resolvePool(st, 'speed', root.poolIds?.speed);
    const speedW = { ...(poolWeights(st, 'speed', root.poolIds?.speed, blocks.speed.w)) };
    const randomSpeed = speedW['*'] ?? 0;
    delete speedW['*'];
    if (randomSpeed > 0) {
      const poolSpeedEntries = speedPool ? Object.entries(speedPool.w).filter(([id, w]) => id !== '*' && w > 0) : [];
      if (poolSpeedEntries.length) {
        for (const [id, w] of poolSpeedEntries) speedW[id] = (speedW[id] ?? 0) + randomSpeed * w;
      } else {
        const options = speedOptionIds(s.modules);
        for (const id of options) speedW[id] = (speedW[id] ?? 0) + randomSpeed;
      }
    }
    out.push({
      b0, b1, manual: !z.id.startsWith('auto:'),
      cuts: blocks.cuts, speedBlock: { ...blocks.speed, w: speedW }, seed: { ...blocks.seeds, shots: z.seeds.shots },
      ...(mediaIds.length ? { mediaIds } : {}),
      order: set.order ?? st.order,
      transitions: trWeights,
      transitionRate: blocks.tr.rate, transitionBeats: blocks.tr.beats,
    });
    const effectIds = s.modules.filter((m) => m.kind === 'effect').map((m) => m.id);
    const localRules = blocks.fx.map((r, index) => {
      const moduleId = r.moduleId === '*' ? effectIds[(blocks.seeds.fx + index) % effectIds.length] : r.moduleId;
      return { ...(st.rules.find((base) => base.moduleId === moduleId) ?? {}),
        id: r.moduleId === '*' ? `random:${index}` : moduleId, moduleId, on: true, when: r.when, every: r.every,
        chance: r.chance, levels: [0, 1, 2] as (0 | 1 | 2)[] };
    }).filter((r) => !!r.moduleId);
    for (const r of localRules) {
      const o = ruleOpt(r, st, s);
      if (!o) continue;
      if (!lanes.includes(r.moduleId)) lanes.push(r.moduleId);
      rules.push({ ...o, id: `${z.id}:${r.id}`, span: [b0, b1], lane: lane0 + lanes.indexOf(r.moduleId), seed: blocks.seeds.fx });
    }
  }
  return { zones: out, rules };
}

function animPresetsMeta(s: S): Record<string, AnimPresetMeta> | undefined {
  const presets = usePrefs.getState().animPresets;
  if (!presets.length) return undefined;
  const mediaIds = new Set(s.media.filter((m) => !m.missing).map((m) => m.id));
  const out: Record<string, AnimPresetMeta> = {};
  for (const p of presets) {
    const used = usedImageSlots(p.item);
    const beats = Math.max(1, Math.ceil(Math.max(...p.item.layers.map((l) => l.toBeat), 1) - 1e-6));
    const missing = used.filter((sl) => !sl.mediaId || !mediaIds.has(sl.mediaId));
    const missingSubj = missing.filter((sl) => sl.role === 'subject' || sl.role === 'copy');
    const needSubject = missingSubj.some((sl) => sl.cutout?.mode !== 'off');
    const needReveal = missing.some((sl) => sl.role === 'reveal');
    const subjectCount = Math.max(1, missingSubj.length);
    const selfContained = missing.length === 0;
    const ownMedia = used.find((sl) => sl.mediaId && mediaIds.has(sl.mediaId))?.mediaId ?? undefined;
    out[`my:${p.id}`] = { beats, needSubject, needReveal, subjectCount, selfContained, ...(ownMedia ? { mediaId: ownMedia } : {}) };
  }
  return out;
}

/** 設定 → 編排器的選項（只留目前存在的模組 / 組合） */
export function planOptions(st: AutoEditSettings, s: S = useStore.getState()): PlanOptions {
  const tr = transitionOpts(st, s);
  for (const m of s.modules.filter((m) => m.kind === 'transition' && st.peak?.trWeights && trWeight(st.peak.trWeights, m.id) > 0))
    if (!tr.some((t) => t.id === m.id)) tr.push({ ...transitionOpt(m), weight: 0 });
  // 第幾條特效層 = 設定裡的順序（關掉的那層空著，下面的不會往上擠）
  // 關掉（隱藏）的特效層 / 跳出 / 變速照樣編排，只是不放進這一版（見 planHide）：開關不會讓其他東西跟著變
  const rules = st.rules.map((r, lane): RuleOpt | null => { const o = ruleOpt({ ...r, on: true }, st, s); return o && { ...o, lane }; }).filter((r): r is RuleOpt => !!r);
  const presets = animPresetsMeta(s);
  const defaultPopPool = resolvePool(st, 'pop');
  const poolPopVariants = defaultPopPool
    ? Object.entries(defaultPopPool.w).filter(([id, w]) => id !== '*' && w > 0).map(([id]) => id as AutoAnimVariant)
    : [];
  const effectivePopVariants = poolPopVariants.length ? poolPopVariants : st.popVariants;
  const pops = effectivePopVariants.length ? { variants: effectivePopVariants, per32: st.popsPer32, text: st.popText, ...(presets ? { presets } : {}) } : undefined;
  const speed = st.speedVariants.length ? { variants: st.speedVariants, per32: st.speedsPer32, intensity: st.speedIntensity, every: !!st.speedEvery, boost: st.speedBoost ?? 1 } : undefined;
  const remapMods = s.modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat');
  const remaps = remapMods.length ? Object.fromEntries(remapMods.map((m) => [m.id, { id: m.id, code: m.code }])) : undefined;
  const defaultOrder = resolveMediaSet(st, st.defaultMediaSetId).order ?? st.order;
  return { transitions: tr, accents: [], dropHit: null, rules, kenBurns: st.kenBurns, order: defaultOrder, pops, speed, peak: st.peak, ...(remaps ? { remaps } : {}) };
}

/** 這一版的片段、特效、音樂、動畫（那一版自己的時間，0 = 歌的開頭） */
export function takeItems(_s: unknown, id: string) {
  const t = takeById(id);
  return { clips: t?.clips ?? [], effects: t?.effects ?? [], audios: t?.audios ?? [], anims: t?.anims ?? [] };
}
/** 已不使用（每一版自己存，時間軸上改不到）；留著給還在呼叫的地方 */
export function takeSig(_s: unknown, _id: string): string { return ''; }
/** 「再一版」：正在編輯的那一版還在 */
export function canReplaceLast(): boolean {
  return !!takeById(useAutoEdit.getState().lastTake?.id);
}
lastTake.replaceable = canReplaceLast;

export type AutoEditError = 'noMusic' | 'noMedia' | 'noKey' | 'empty' | 'cancelled';
/** 進度：音樂 / 素材分析（第幾個、共幾個）/ AI 導演 */
export type AutoEditProgress = { stage: 'music' } | { stage: 'media'; i: number; n: number; name: string; frac: number } | { stage: 'matte'; i: number; n: number; name: string }
  | { stage: 'director'; retry?: { n: number; wait: number; format?: boolean }; files?: number; images?: number; batch?: { done: number; total: number } }
  | { stage: 'directed'; list: { name: string; roles: string[]; weight: number; note: string; use?: [number, number][]; avoid?: [number, number][] }[] }
  | { stage: 'plan' }
  | { stage: 'lead'; files: number; spans: number; skipped: number; unsure?: true; /** 只拿來決定追誰 */ weak?: true; /** 使用者指定的 */ picked?: true; /** 指定的主角在素材裡找不到 */ missing?: true };

/**
 * 依主角改寫素材分析：leadPts = 主角的臉在哪（每個鏡頭從這裡開始追）。
 * strong = 也把分析換成主角的（有沒有人只看主角）、避開只有別人的範圍、只有別人的圖片不用；
 * 不 strong = 只記主角在哪，其他照原本的分析
 */
function applyLead(sampled: Map<string, Sampled>, lead: Lead, strong: boolean) {
  const extra = new Map<string, Partial<PlanMedia>>();
  const notes = new Map<string, (t: number) => string>();
  let files = 0, spans = 0, skipped = 0;
  for (const [id, x] of sampled) {
    if (x.info?.facesAt) {
      const r = leadInfo(x.info, x.info.facesAt, lead);
      const pts = r.states.flatMap((s, i) => {
        const b = s === 'lead' ? x.info!.facesAt![i]!.filter((f) => isLead(f, lead)).sort((p, q) => q.h - p.h)[0] : null;
        return b ? [{ t: i * x.info!.step, x: b.x, y: b.y, w: b.w ?? b.h, h: b.h }] : [];
      });
      if (pts.length) files++;
      const near = r.states.flatMap((s, i) => {
        const b = s === 'lead' ? null : guessLead(x.info!.facesAt![i], lead);
        return b ? [{ t: i * x.info!.step, x: b.x, y: b.y, w: b.w ?? b.h, h: b.h }] : [];
      });
      const nearPt = near.length ? { leadNear: near } : {};
      if (!strong) {
        extra.set(id, { leadKnown: true, ...(pts.length ? { leadPts: pts } : {}), ...nearPt });
        continue;
      }
      extra.set(id, { info: { ...x.info, faces: r.faces, people: r.people }, people: r.people.reduce((s, v) => s + v, 0) / Math.max(1, r.people.length), ban: r.ban, leadPts: pts, leadKnown: true, ...nearPt });
      spans += r.ban.length;
      // 給 AI 導演看：這一格有沒有主角
      const step = x.info.step, sampledIdx = r.states.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
      notes.set(id, (t) => {
        const i = sampledIdx.reduce((best, k) => (Math.abs(k * step - t) < Math.abs(best * step - t) ? k : best), sampledIdx[0] ?? 0);
        const s = r.states[i];
        return s === 'lead' ? ' [main person]' : s === 'others' ? ' [only other people]' : '';
      });
    } else if (x.faceList?.length) {
      const lf = x.faceList.filter((f) => isLead(f, lead)).sort((p, q) => q.h - p.h)[0];
      if (lf) files++;
      const gf = lf ? null : guessLead(x.faceList, lead);
      const pt = lf ? { leadPts: [{ t: 0, x: lf.x, y: lf.y, w: lf.w ?? lf.h, h: lf.h }] }
        : gf ? { leadNear: [{ t: 0, x: gf.x, y: gf.y, w: gf.w ?? gf.h, h: gf.h }] } : {};
      if (!strong) {
        extra.set(id, { leadKnown: true, ...(lf ? { face: lf, ...pt } : {}) });
        continue;
      }
      const others = !lf && x.faceList.some((f) => f.emb);
      if (others) skipped++;
      extra.set(id, { leadKnown: true, face: lf ?? null, people: lf ? Math.min(1, lf.h / 0.25) : 0, ...pt, ...(others ? { weight: 0 } : {}) });
      notes.set(id, () => (lf ? ' [main person]' : others ? ' [only other people]' : ''));
    }
  }
  return { extra, notes, files, spans, skipped, strong };
}

export interface Prep {
  key: string;
  signature: string;
  song: AeSong;
  music: MusicInfo;
  media: Footage[];
  frames: Footage[];
  extra: Map<string, Partial<PlanMedia>>;
  opts: PlanOptions;
  /** 還沒套能量曲線的分析（排的時候用目前的能量曲線） */
  raw: MusicInfo;
  /** 準備時有沒有做主體跳出的去背（之後才打開跳出：要重新準備） */
  pops: boolean;
  popWhy: Partial<Record<PopWhy, number>>;
  warn?: string;
  recipe: Recipe;
  n: number;
}
let lastPrep: Prep | null = null;
export const footageSignature = (s: S, st: AutoEditSettings) => {
  const song = aeSong(s, st);
  return JSON.stringify({
    feet: allAeFootage(s, st).map((m) => [m.id, m.srcId, m.from, m.duration, m.crop]),
    analyze: st.analyze,
    lead: st.lead ? [st.lead.thumb, st.lead.mixed ?? false] : null,
    director: st.director,
    direction: !st.director && st.direction ? st.direction : null,
    sets: st.mediaSets?.map((ms) => [ms.id, ms.analyze ?? null, ms.lead ? [ms.lead.thumb, ms.lead.mixed ?? false] : null]),
    jointCutouts: (song?.jointCards ?? []).filter((c) => c.zoneId && (c.cutout || c.cutouts?.some(Boolean)))
      .map((c) => [c.id, c.zoneId, c.cutouts ?? [c.cutout]]),
  });
};
export function cachedPrep(): Prep | null {
  const s = useStore.getState(), st = useAutoEdit.getState(), song = aeSong(s, st);
  const src = song && songSource(s, song);
  if (!lastPrep || !song || !src || lastPrep.key !== songKey(song) || lastPrep.n !== src.beats.length ||
      lastPrep.signature !== footageSignature(s, st) || (st.popOn && st.popVariants.length > 0 && !lastPrep.pops)) return null;
  return lastPrep;
}

export async function prepareAutoEdit(onProgress: (p: AutoEditProgress) => void = () => {}, signal?: AbortSignal,
  { director }: { director: boolean } = { director: false }): Promise<Prep | { error: AutoEditError }> {
  const st = useAutoEdit.getState();
  const s = useStore.getState();
  const song = aeSong(s, st);
  const src0 = song && songSource(s, song);
  if (!song || !src0) return { error: 'noMusic' };
  const media = allAeFootage(s, st);
  if (!media.length) return { error: 'noMedia' };
  if (director && !useAiSettings.getState().key) return { error: 'noKey' };
  const stopped = () => !!signal?.aborted;
  onProgress({ stage: 'music' });
  const raw = await analyzeSource(src0);
  const music = shapeMusic(raw, st.shape);
  if (stopped()) return { error: 'cancelled' };

  const extra = new Map<string, Partial<PlanMedia>>();
  let warn: string | undefined;
  const setConfigs = [
    { ids: new Set(mediaSetFootage(s, st).map((m) => m.id)), analyze: st.analyze, lead: st.lead },
    ...(st.mediaSets ?? []).map((ms) => ({
      ids: new Set(mediaSetFootage(s, ms).map((m) => m.id)),
      analyze: ms.analyze ?? st.analyze,
      lead: ms.lead ?? null,
    })),
  ];
  const analyzeIds = new Set(setConfigs.filter((c) => c.analyze).flatMap((c) => [...c.ids]));
  const need = media.filter((m) => analyzeIds.has(m.id) || director);
  const sampled = need.length ? await sampleAll(need, (i, n, name, frac) => onProgress({ stage: 'media', i, n, name, frac }), stopped) : new Map<string, Sampled>();
  if (stopped()) return { error: 'cancelled' };
  for (const m of media) {
    const x = m.crop && sampled.get(m.id);
    if (x) sampled.set(m.id, cropSampled(x, m.crop!));
  }
  for (const [id, x] of sampled) {
    if (analyzeIds.has(id)) extra.set(id, { ...(x.info ? { info: x.info } : {}), ...(x.people !== undefined ? { people: x.people, face: x.face } : {}) });
  }
  // 主角：使用者指定的人，或所有素材裡出現最多的那個人（臉的特徵分群）。
  // 夠明顯（或指定的）= 追他、避開只有別人的片段；只是比別人多 = 只拿來決定追誰
  const notes = new Map<string, (t: number) => string>();
  if (analyzeIds.size) {
    const analyzedSampled = new Map([...sampled].filter(([id]) => analyzeIds.has(id)));
    const all = [...analyzedSampled.values()].flatMap((x) => [...(x.info?.facesAt ?? []).flatMap((l) => l ?? []), ...(x.faceList ?? [])])
      .filter((f): f is typeof f & { emb: number[] } => !!f.emb);
    const frames = [...analyzedSampled.values()].flatMap((x) => [...(x.info?.facesAt ?? []), ...(x.faceList ? [x.faceList] : [])]);
    const found = findLead(all);
    const setLeads = setConfigs.filter((c) => c.analyze && c.lead);
    const mergedLeadIds = new Set<string>();
    for (const cfg of setLeads) {
      const subSampled = new Map([...analyzedSampled].filter(([id]) => cfg.ids.has(id)));
      if (!subSampled.size || !cfg.lead) continue;
      const picked = applyLead(subSampled, pickedLead(refineLead(cfg.lead.emb, all)), !cfg.lead.mixed);
      if (picked.files) {
        for (const [id, v] of picked.extra) { extra.set(id, { ...extra.get(id), ...v }); mergedLeadIds.add(id); }
        for (const [id, f] of picked.notes) notes.set(id, f);
        onProgress({ stage: 'lead', files: picked.files, spans: picked.spans, skipped: picked.skipped, ...(picked.strong ? {} : { weak: true as const }), picked: true });
      }
    }
    const autoSampled = new Map([...analyzedSampled].filter(([id]) => !mergedLeadIds.has(id)));
    if (autoSampled.size && !st.lead) {
      const r = confidentLead(found, found ? leadShare(frames, found) : 0) ? applyLead(autoSampled, found, true)
        : followableLead(found) ? applyLead(autoSampled, found, false) : null;
      if (r?.files) {
        for (const [id, v] of r.extra) extra.set(id, { ...extra.get(id), ...v });
        for (const [id, f] of r.notes) notes.set(id, f);
        onProgress({ stage: 'lead', files: r.files, spans: r.spans, skipped: r.skipped, ...(r.strong ? {} : { weak: true as const }) });
      } else if (all.length) onProgress({ stage: 'lead', files: 0, spans: 0, skipped: 0, unsure: true });
    } else if (st.lead && !mergedLeadIds.size && all.length) {
      const r = confidentLead(found, found ? leadShare(frames, found) : 0) ? applyLead(analyzedSampled, found, true)
        : followableLead(found) ? applyLead(analyzedSampled, found, false) : null;
      if (r?.files) {
        for (const [id, v] of r.extra) extra.set(id, { ...extra.get(id), ...v });
        for (const [id, f] of r.notes) notes.set(id, f);
        onProgress({ stage: 'lead', files: r.files, spans: r.spans, skipped: r.skipped, ...(r.strong ? {} : { weak: true as const }), missing: true });
      } else onProgress({ stage: 'lead', files: 0, spans: 0, skipped: 0, unsure: true, missing: true });
    }
  }
  // 主體跳出：替候選圖片去背、量主體；frames = 影片裡拿來做主體跳出的那幾格（當成另外的素材）
  const frames: Footage[] = [];
  // 去背了但不能用的原因（沒有主體跳出時告訴使用者）
  const popWhy: Partial<Record<PopWhy, number>> = {};
  const miss = (w: PopWhy) => (popWhy[w] = (popWhy[w] ?? 0) + 1);
  if (st.popOn && st.popVariants.length) {
    const imgs = media.filter((m) => m.kind === 'image').slice(0, POP_MAX_IMAGES);
    for (let i = 0; i < imgs.length; i++) {
      if (stopped()) return { error: 'cancelled' };
      const m = imgs[i];
      const x = extra.get(m.id);
      onProgress({ stage: 'matte', i: i + 1, n: imgs.length, name: m.name });
      try {
        // 圖片：有分析過就用最大的臉（沒有臉 = 不能用）；有裁切的不做（去背是看整張）
        const pop = await popInfo(m, s, 0, m.crop ? null : x?.face !== undefined ? x.face : undefined);
        if (pop.why) miss(pop.why);
        extra.set(m.id, { ...extra.get(m.id), pop });
      } catch {
        miss('fail');
        // 去背失敗（模型載入失敗之類）：這張不做主體跳出
      }
    }
    // 影片：挑幾格去背（有主角就挑主角的臉最大的那幾格），主體跳出後揭露那一拍直接從這格接著播
    const cands = popFrameCandidates(media, extra, Math.random, recentPopFrames);
    for (let i = 0; i < cands.length; i++) {
      if (stopped()) return { error: 'cancelled' };
      const { m, t, face } = cands[i];
      const real = s.media.find((x) => x.id === (m.srcId ?? m.id));
      if (!real) continue;
      const at = (m.from ?? 0) + t;
      onProgress({ stage: 'matte', i: i + 1, n: cands.length, name: `${m.name} @${t.toFixed(1)}s` });
      try {
        const pop = await popInfo(real, s, at, face);
        if (!pop.ok && !pop.loose) { miss(pop.why ?? 'fail'); continue; }
        const id = `${m.id}@${t.toFixed(2)}`;
        frames.push({ ...m, id, srcId: real.id, from: at, duration: m.duration - t });
        extra.set(id, { pop, popOnly: true, srcId: m.id, ...(extra.get(m.id)?.roles ? { roles: extra.get(m.id)!.roles } : {}) });
      } catch {
        miss('fail');
        // 去背失敗：這格不用
      }
    }
    for (const card of song.jointCards ?? []) for (let i = 0; i < Math.max(card.cutouts?.length ?? 0, card.cutout ? 1 : 0); i++) {
      const cutout = jointCutout(card, i);
      if (!card.zoneId || !cutout) continue;
      if (stopped()) return { error: 'cancelled' };
      const real = s.media.find((x) => x.id === cutout.mediaId);
      if (!real) continue;
      const at = real.kind === 'video' ? cutout.time ?? 0 : 0;
      onProgress({ stage: 'matte', i: 1, n: 1, name: real.name });
      try {
        const pop = await popInfo(real, s, at, undefined, cutout.fix);
        if (!pop.ok && !pop.loose) continue;
        const id = `${real.id}@joint:${card.id}:${i}`;
        frames.push({ ...real, id, srcId: real.id, from: at, duration: real.kind === 'video' ? Math.max(0.2, real.duration - at) : Infinity });
        extra.set(id, { pop, popOnly: true, srcId: real.id });
      } catch {
        // 去背失敗：這張不做段落進場手動遮罩
      }
    }
  }
  if (!director && st.direction) for (const [id, d] of Object.entries(st.direction)) {
    const m = media.find((x) => x.id === id);
    if (!m) continue;
    const prev = extra.get(id);
    const ban = [...(prev?.ban ?? []), ...(d.avoid ?? [])];
    const weight = prev?.weight === 0 || m.kind === 'video' && ban.length && freeRoom(m.duration, ban) < 0.5 ? 0 : d.weight;
    extra.set(id, { ...prev, roles: d.roles, weight, highlights: d.highlights, ban, popSuit: d.pop });
  }
  if (director) {
    const picks = directorShots(media, sampled);
    onProgress({ stage: 'director', files: media.length, images: [...picks.values()].reduce((s, l) => s + l.length, 0) });
    try {
      const dir = await directMedia(music, media, sampled, st.directorNote, signal, (n, wait, format) => onProgress({ stage: 'director', retry: { n, wait, format } }),
        (done, total) => onProgress({ stage: 'director', batch: { done, total } }),
        (failed, total, e) => { warn = $t('AI 導演 {0}/{1} 批沒回應，那些素材改用一般分配：{2}', failed, total, aiErrorText(toAiError(e))); },
        (id, t) => notes.get(id)?.(t) ?? '');
      for (const [id, d] of dir) {
        const m = media.find((x) => x.id === id);
        // 能用的部分不到半秒 = 整支不用
        // 導演說要避開的 + 主角辨識說只有別人的，都不用；主角辨識說不用的圖照樣不用
        const prev = extra.get(id);
        const ban = [...(prev?.ban ?? []), ...d.avoid];
        const weight = prev?.weight === 0 || m?.kind === 'video' && ban.length && freeRoom(m.duration, ban) < 0.5 ? 0 : d.weight;
        extra.set(id, { ...prev, roles: d.roles, weight, highlights: d.highlights, ban, popSuit: d.pop });
      }
      onProgress({ stage: 'directed', list: media.filter((m) => dir.has(m.id)).map((m) => ({ name: m.name, ...dir.get(m.id)!, weight: extra.get(m.id)?.weight ?? dir.get(m.id)!.weight })) });
      useAutoEdit.getState().set({ direction: Object.fromEntries(dir) });
    } catch (e) {
      // 導演失敗（額度、網路）：照樣剪，只是沒有 AI 的分配
      warn = $t('AI 導演失敗，改用一般分配：{0}', aiErrorText(toAiError(e)));
    }
  }

  if (stopped()) return { error: 'cancelled' };
  // 拍數跟存下來的編排不一樣（例如剛開專案，AI 節拍還沒載入）：不要刪掉存的編排，拍數對了就會再用它
  const opts = prepOptions(song, src0.beats, music);
  const result: Prep = { key: songKey(song), signature: footageSignature(s, st), song, music, raw, pops: !!(st.popOn && st.popVariants.length),
    media: [...media, ...frames], frames, extra, opts, popWhy, warn, recipe: { ...st.params }, n: src0.beats.length };
  lastPrep = result;
  return result;
}

/** 目前的設定 → 編排選項（風格、分段、跳出 / 變速 / 特效層開關都照現在的；改了設定不用重新準備） */
function prepOptions(song: AeSong, beats: { t: number }[], music: MusicInfo): PlanOptions {
  const st = useAutoEdit.getState(), s = useStore.getState();
  const opts = planOptions(st, s);
  const sections = songZones(song, beats, music, st.params).list;
  const zo = zoneOptions(sections, beats, st, s, st.rules.length, song.b);
  const jointEvents = popSlots(music, 0, beats.length);
  if (zo.zones.length) opts.zones = zo.zones;
  if (sections.some((z) => z.fx)) opts.rules = zo.rules;
  else if (zo.rules.length) opts.rules = [...(opts.rules ?? []), ...zo.rules];
  if (sections.length > 1) opts.joints = sections.slice(1).map((z, index) => {
    const b = zoneBeat(z.t0, beats, song.b);
    if (song.lockedEntrances?.includes(index + 1)) return { b, on: false, pop: {}, speed: {}, seed: zoneSeeds(`${songKey(song)}:${z.id}`).cuts };
    if (song.jointCards) {
      const card = song.jointCards.find((c) => c.zoneId === z.id);
      return {
        b,
        on: !!card,
        pop: poolWeights(st, 'pop', card?.popPoolId, card?.pop ?? {}),
        speed: poolWeights(st, 'speed', card?.speedPoolId, card?.speed ?? {}),
        seed: card?.seed ?? zoneSeeds(`${songKey(song)}:${z.id}`).cuts,
        ...(card ? (() => {
          const cuts = Array.from({ length: Math.max(card.cutouts?.length ?? 0, card.cutout ? 1 : 0) }, (_, i) => jointCutout(card, i));
          const ids = cuts.map((c, i) => c ? `${c.mediaId}@joint:${card.id}:${i}` : null);
          const edits = cuts.map((c) => c?.fix?.length ? { mediaId: c.mediaId, fix: c.fix } : null);
          return { ...(ids.length ? { cutoutMediaIds: ids } : {}), ...(edits.length ? { cutoutEdits: edits } : {}),
            ...(ids[0] ? { cutoutMediaId: ids[0] } : {}), ...(edits[0] ? { cutoutEdit: edits[0] } : {}) };
        })() : {}),
      };
    }
    const rising = [...jointEvents.drops, ...jointEvents.rises].some((v) => Math.abs(v - b) < 1);
    const joint = song.joints?.[z.id] ?? defaultJoint(st.popVariants, rising);
    return { b, ...joint, seed: song.joints?.[z.id]?.seed ?? zoneSeeds(`${songKey(song)}:${z.id}`).cuts };
  });
  if (opts.pops) opts.pops = { ...opts.pops, recent: recentPops, recentMedia: recentPopMedia };
  return opts;
}

export function lockedFor(prep: Prep): PlanOptions['locked'] | undefined {
  if (!canReplaceLast()) return undefined;
  const old = takeItems(useStore.getState(), useAutoEdit.getState().lastTake!.id);
  const audio = old.audios.find((x) => x.mediaId === prep.song.mediaId) ?? songClip(prep.song, 0, 'song');
  const src = musicSource(useStore.getState(), audio);
  if (!src) return undefined;
  const spans = (items: { start: number; duration: number }[]) => items.map((x) => lockedBeats(src, x.start, x.start + x.duration));
  return { shots: spans([...old.clips.filter((x) => x.locked), ...old.anims.filter((x) => x.locked)]),
    fx: spans(old.effects.filter((x) => x.locked)) };
}

const nextSeed = () => (Math.random() * 2 ** 31) >>> 0;
export function planBoard(prep: Prep, board?: AeBoard, reroll: { cuts?: boolean; shots?: boolean; tr?: boolean; fx?: boolean; all?: boolean } = {}, replaceLast = !!board): { plan: EditPlan; board: AeBoard } {
  const valid = board?.n === prep.n ? board : undefined;
  const st = useAutoEdit.getState();
  const prior = valid && st.song && songKey(st.song) === songKey(prep.song) ? st.song.plan?.seeds : undefined;
  const seeds = { cuts: prior && !reroll.all && !reroll.cuts ? prior.cuts : nextSeed(),
    shots: prior && !reroll.all && !reroll.shots ? prior.shots : nextSeed(),
    tr: prior && !reroll.all && !reroll.tr ? prior.tr : nextSeed(),
    fx: prior && !reroll.all && !reroll.fx ? prior.fx : nextSeed() };
  const pins = reroll.all || reroll.shots ? undefined : valid;
  const manualCuts = valid?.cuts;
  const fixedRanges = valid?.fixedRanges?.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && a < b);
  const locked = replaceLast ? lockedFor(prep) : undefined;
  const src = songSource(useStore.getState(), prep.song);
  if (!src) throw new Error('Music source is unavailable');
  // 用目前的設定排（開關、風格、能量曲線改了，重排就看得到）
  const music = shapeMusic(prep.raw, st.shape);
  const activeSong = st.song && songKey(st.song) === songKey(prep.song) ? st.song : prep.song;
  const opts: PlanOptions = { ...prepOptions(activeSong, src.beats, music), ...(locked ? { locked } : {}) };
  // 前幾版用過的跳出：用準備時的那份（同一個種子重排，跳出不會每次都換）
  if (opts.pops && prep.opts.pops) opts.pops = { ...opts.pops, recent: prep.opts.pops.recent, recentMedia: prep.opts.pops.recentMedia };
  const reusableFocuses = new Map(allAeFootage(useStore.getState(), st).map((item) => [item.id, item.focuses]));
  const media = prep.media.map((item) => ({ ...item, focuses: reusableFocuses.get(item.id) }));
  const plan = planFor(src, music, media, { ...st.params }, seeds.cuts, opts, undefined, prep.extra,
    pins || manualCuts?.length ? { shots: pins?.shots, cuts: manualCuts, fixedRanges } : undefined, seeds);
  const next: AeBoard = { n: prep.n, shots: pins?.shots.filter((pin) => prep.media.some((m) => m.id === pin.mediaId && !prep.extra.get(m.id)?.popOnly) &&
    plan.shots.some((shot) => Math.abs(shot.b0 - pin.b0) < 1e-6)) ?? [],
    ...(manualCuts?.length ? { cuts: manualCuts.filter((b) => Number.isFinite(b) && b > 0 && b < prep.n) } : {}),
    ...(manualCuts?.length && fixedRanges?.length ? { fixedRanges } : {}),
    ...(valid?.locks?.length ? { locks: valid.locks } : {}) };
  return { plan, board: next };
}

export function placePlan(prep: Prep, plan: EditPlan, replaceLast = false, force = false): { shots: number; effects: number; pops: number; masks?: number; popStats?: PopStats; ramps?: number; rampable?: number; speedSkip?: EditPlan['speedSkip']; warn?: string } | { error: AutoEditError } {
  // 再一版 = 換掉正在編輯的那一版的內容（指向它的片段一起變）；新的一版 = 新增一版 + 時間軸最後面一塊；一步復原
  const replace = replaceLast && (force || canReplaceLast()) ? useAutoEdit.getState().lastTake?.id ?? null : null;
  const { song, media, frames, popWhy, warn } = prep;
  const st = useAutoEdit.getState();
  const s = useStore.getState();
  beginHistoryTransaction();
  let ok = false;
  let shots = 0, nfx = 0, plannedPops = 0, masks = 0, ramps = 0, rampable = 0;
  let popStats: PopStats | undefined;
  let speedSkip: EditPlan['speedSkip'];
  try {
    // 上一版鎖住的東西：剪完原封不動放回去
    const old = replace ? takeItems(null, replace) : { clips: [], effects: [], audios: [], anims: [] };
    const kept = { clips: old.clips.filter((x) => x.locked), effects: old.effects.filter((x) => x.locked), audios: old.audios.filter((x) => x.locked), anims: old.anims.filter((x) => x.locked) };
    const take = replace ?? uid();
    // 那一版自己的時間：歌從 0 開始
    const audio = songClip(song, 0, uid(), take);
    const src = musicSource(s, audio);
    if (!src) return { error: 'noMusic' };
    recentPops = [...recentPops, ...plan.pops.map((x) => x.variant)].slice(-RECENT_POPS);
    useAutoEditRun.setState({ pops: { key: songKey(song), list: plan.pops.map((x) => ({ b: x.b1, variant: x.variant })) } });
    recentPopMedia = [...recentPopMedia, ...plan.pops.flatMap((x) => [x.mediaId, ...(x.revealMediaId ? [x.revealMediaId] : [])])].slice(-RECENT_POPS);
    recentPopFrames = [...recentPopFrames, ...plan.pops.flatMap((x) => [x.mediaId, x.revealMediaId ?? '']).flatMap((id) => {
      const f = frames.find((m) => m.id === id);
      return f ? [{ src: f.srcId ?? f.id, t: f.from ?? 0 }] : [];
    })].slice(-RECENT_POPS);
    const { clips, effects, anims } = planItems(plan, src, s, media, planHide(st));
    if (!clips.length) return { error: 'empty' };
    plannedPops = st.popOn ? plan.pops?.length ?? 0 : 0;
    masks = plan.pops.filter((x) => x.variant === 'silhouetteWindow' || x.variant === 'subjectHole').length;
    popStats = st.popOn && st.popVariants.length && plan.popStats ? { ...plan.popStats, why: popWhy } : undefined;
    // 歌鎖住了：用鎖住的那一段，不再放一次
    const tag = <T extends { take?: string }>(l: T[]) => l.map((x) => ({ ...x, take }));
    const prior = takeById(take);
    const name = prior?.name ?? $t('自動剪輯 {0}', useAutoEdit.getState().takes.length + 1);
    const next = buildTake(take, name, {
      clips: [...tag(clips), ...kept.clips], effects: [...tag(effects), ...kept.effects],
      audios: kept.audios.length ? kept.audios : [audio], anims: [...tag(anims), ...kept.anims],
    }, 0);
    // 再一版：這一版記住的歌 / 風格留著（之後的設定變更會再更新）
    putTake(prior ? { ...next, song: prior.song, style: prior.style, sets: prior.sets } : { ...next, sets: setsForNewTake(useAutoEdit.getState()) });
    if (!replace) {
      const at = snapFrame(projectDuration(useStore.getState()));
      const block = makeClip({ mediaId: '', nest: take, name, start: at, duration: next.duration, trackId: useStore.getState().tracks.video[0]?.id ?? '', in: 0 });
      useStore.setState((x) => ({ clips: [...x.clips, block] }));
    } else {
      // 這一版變短：指向它的片段不要超過結尾（長度壞掉的也一起修）
      useStore.setState((x) => ({ clips: x.clips.map((c) => c.nest !== take ? c
        : !Number.isFinite(c.in) || !Number.isFinite(c.duration) ? { ...c, in: 0, duration: Math.max(1 / 30, next.duration) }
        : c.in + c.duration > next.duration + 1e-4 ? { ...c, duration: Math.max(1 / 30, next.duration - c.in) } : c) }));
    }
    useAutoEdit.getState().set({ lastTake: { id: take, sig: '' } });
    ok = true;
    shots = clips.length;
    nfx = effects.length;
    // 變速：實際套用了幾個鏡頭（曲線有在動的）/ 可以套的影片鏡頭
    if (st.speedOn && (st.speedVariants.length || plan.shots.some((x) => !!x.speed))) {
      ramps = clips.filter((c) => c.remap?.moduleId && c.remap.moduleId !== 'remap-none').length;
      rampable = plan.shots.filter((x) => media.find((m) => m.id === x.mediaId)?.kind === 'video').length;
      speedSkip = plan.speedSkip;
    }
  } finally {
    endHistoryTransaction(ok);
  }
  return { shots, effects: nfx, pops: plannedPops, ...(masks ? { masks } : {}), ...(popStats ? { popStats } : {}), ...(rampable ? { ramps, rampable, speedSkip } : {}), ...(warn ? { warn } : {}) };
}

export async function runAutoEdit(replaceLast = false, onProgress: (p: AutoEditProgress) => void = () => {}, signal?: AbortSignal) {
  const prep = await prepareAutoEdit(onProgress, signal, { director: useAutoEdit.getState().director });
  if ('error' in prep) return prep;
  onProgress({ stage: 'plan' });
  const existing = replaceLast ? prep.song.board : undefined;
  const { plan, board } = planBoard(prep, existing, existing ? { cuts: true, shots: true, tr: true, fx: true } : {}, replaceLast);
  beginHistoryTransaction();
  let ok = false;
  try {
    const result = placePlan(prep, plan, replaceLast);
    if (!('error' in result)) { useAutoEdit.getState().set({ song: { ...prep.song, board, plan } }); ok = true; }
    return result;
  } finally { endHistoryTransaction(ok); }
}

export async function applyBoard(board: AeBoard, force = false) {
  const prep = cachedPrep() ?? await prepareAutoEdit(() => {}, undefined, { director: false });
  if ('error' in prep) return prep;
  const { plan, board: next } = planBoard(prep, board, {}, force || canReplaceLast());
  beginHistoryTransaction();
  let ok = false;
  try {
    const result = placePlan(prep, plan, force || canReplaceLast(), force);
    if (!('error' in result)) { useAutoEdit.getState().set({ song: { ...prep.song, board: next, plan } }); ok = true; }
    return result;
  } finally { endHistoryTransaction(ok); }
}

/** 執行狀態（面板的進度條）：label = 現在在做什麼、frac = 0..1（null = 不知道要多久）、result = 上一次的結果 */
export interface AutoEditRun {
  running: boolean;
  label: string;
  frac: number | null;
  result: { ok: boolean; text: string } | null;
  /** 這次做了哪些步驟（AI 分頁顯示用；每一步一行） */
  log: string[];
  /** 最近一版的主體跳出：在哪一拍揭露（歌的拍號）、哪一種；key = 哪首歌哪一段（songKey） */
  pops?: { key: string; list: { b: number; variant: AutoAnimVariant }[] };
}
export const useAutoEditRun = create<AutoEditRun>(() => ({ running: false, label: '', frac: null, result: null, log: [] }));

const ROLE: Record<string, string> = { intro: '開頭', build: '鋪陳', drop: '高潮', body: '主體', outro: '結尾' };
/** 導演對一個素材的安排（一行） */
const sec = (v: number) => (Math.round(v * 10) / 10).toString();
const spanText = (l: [number, number][]) => l.map(([a, b]) => `${sec(a)}–${sec(b)}s`).join('、');
const directedLine = (d: { name: string; roles: string[]; weight: number; note: string; use?: [number, number][]; avoid?: [number, number][] }) =>
  `${d.name}：${d.weight === 0 ? $t('不用') : d.roles.map((r) => $t(ROLE[r] ?? r)).join(' · ') || $t('主體')}` +
  `${d.weight !== 0 && d.use?.length ? ` · ${$t('用 {0}', spanText(d.use))}` : ''}${d.weight !== 0 && d.avoid?.length ? ` · ${$t('避開 {0}', spanText(d.avoid))}` : ''}` +
  `${d.note ? ` · ${d.note}` : ''}`;
let abort: AbortController | null = null;
export const cancelAutoEdit = () => abort?.abort();

/**
 * 產生一版（進度與結果顯示在自動剪輯面板）；replaceLast = 再一版。
 * quiet：不切到自動剪輯面板（從 AI 分頁開始的，進度顯示在對話裡）。回傳結果（已經在跑 = null）。
 */
export async function generateAutoEdit(replaceLast = false, quiet = false): Promise<{ ok: boolean; text: string; cancelled?: true } | null> {
  if (useAutoEditRun.getState().running) return null;
  abort = new AbortController();
  const set = (p: Partial<AutoEditRun>) => useAutoEditRun.setState(p);
  const step = (line: string) => set({ log: [...useAutoEditRun.getState().log, line] });
  set({ running: true, label: $t('分析音樂…'), frac: null, result: null, log: [] });
  // 從選單開始的也看得到進度
  if (!quiet) void import('../ui/Dock').then((d) => d.useDock.getState().activatePanel('auto')).catch(() => {});
  let lastStep = '';
  // 限流 / 忙碌的等待：狀態列倒數
  let stopTick = () => {};
  const once = (key: string, line: string) => {
    if (key !== lastStep) step(line);
    lastStep = key;
  };
  const done = (result: { ok: boolean; text: string }) => {
    set({ result });
    step(result.text);
    return result;
  };
  try {
    const r = await runAutoEdit(replaceLast, (p) => {
      stopTick();
      if (p.stage === 'director' && p.retry) {
        const n = p.retry.n;
        if (p.retry.format) return void set({ label: $t('AI 回傳的格式有誤，重新請求（第 {0} 次）', n), frac: null });
        stopTick = countdown(p.retry.wait, (left) => set({ label: $t('AI 忙碌，{0} 秒後重試（第 {1} 次）', left, n), frac: null }));
        return;
      }
      if (p.stage === 'directed') {
        for (const d of p.list) step(directedLine(d));
        return;
      }
      if (p.stage === 'lead') {
        if (p.missing) step($t('素材裡找不到指定的主角，改成自動判斷'));
        step(p.unsure ? $t('認不出明顯的主角（臉太少，或好幾個人出現得一樣多）')
          : p.weak ? $t('主角：出現在 {0} 個素材；不夠明顯，只用來決定追誰', p.files)
            : $t(p.picked ? '指定的主角：出現在 {0} 個素材；只有別人的 {1} 段會避開' : '主角：出現在 {0} 個素材；只有別人的 {1} 段會避開', p.files, p.spans) + (p.skipped ? ` · ${$t('{0} 張圖沒有主角，不用', p.skipped)}` : ''));
        return;
      }
      const label = p.stage === 'music' ? $t('分析音樂…')
        : p.stage === 'media' ? $t('分析素材 {0}/{1}：{2}', p.i, p.n, p.name)
          : p.stage === 'matte' ? $t('去背 {0}/{1}：{2}', p.i, p.n, p.name)
            : p.stage === 'plan' ? $t('排鏡頭、疊特效…')
              : p.retry ? $t('AI 忙碌，{0} 秒後重試（第 {1} 次）', p.retry.wait, p.retry.n)
                : p.batch ? $t('AI 導演：{0}/{1} 批', p.batch.done, p.batch.total)
                : p.images !== undefined ? $t('AI 導演在看 {0} 個素材的 {1} 張畫面…', p.files ?? 0, p.images) : $t('AI 導演分配素材…');
      // 重試只顯示在狀態列；分批每完成一批記一行
      if (p.stage === 'director' && p.batch) once(`batch:${p.batch.done}`, label);
      else if (p.stage !== 'director' || !p.retry) once(`${p.stage}:${'i' in p ? p.i : ''}`, label);
      set(p.stage === 'media' ? { label, frac: (p.i - 1 + p.frac) / p.n } : p.stage === 'matte' ? { label, frac: (p.i - 1) / p.n } : { label, frac: null });
    }, abort.signal);
    if ('error' in r) {
      if (r.error === 'cancelled') return { ...done({ ok: false, text: $t('已取消') }), cancelled: true };
      const msg = {
        noMusic: $t('素材庫裡沒有音樂'), noMedia: $t('沒有可用的素材'),
        noKey: $t('AI 導演需要 API 金鑰'), empty: $t('沒有產生任何片段'),
      }[r.error];
      return done({ ok: false, text: msg });
    } else {
      let base = r.pops ? $t('已產生 {0} 個鏡頭、{1} 個主體跳出', r.shots, r.pops) : $t('已產生 {0} 個鏡頭', r.shots);
      if (r.masks) base += $t('（遮罩 {0}）', r.masks);
      // 有開主體跳出卻一個都沒有：說原因
      else if (!r.pops && r.popStats) base += ` · ${$t('主體跳出 0')}（${!r.popStats.slots ? $t('歌曲沒有 drop / 能量上升') : !r.popStats.subjects ? popWhyText(r.popStats.why) : $t('次數 / 間隔')}）`;
      let text = r.effects ? `${base} · ${$t('{0} 個特效', r.effects)}` : base;
      if (r.rampable) {
        // 沒套上的原因（多的排前面）
        const names: Record<string, string> = { spacing: $t('次數 / 間隔'), kind: $t('沒有適合的種類'), short: $t('素材不夠長'), cut: $t('會跨過原本的剪接點'), motion: $t('動作太小'), ban: $t('避開的範圍') };
        const why = Object.entries(r.speedSkip ?? {}).filter(([, n]) => n).sort((x, y) => y[1]! - x[1]!).map(([k, n]) => `${names[k]} ${n}`);
        text += ` · ${$t('變速 {0}/{1}', r.ramps ?? 0, r.rampable)}${why.length ? `（${why.join($t('、'))}）` : ''}`;
      }
      return done(r.warn ? { ok: false, text: `${text} · ${r.warn}` } : { ok: true, text });
    }
  } catch (e) {
    if (abort?.signal.aborted) return { ...done({ ok: false, text: $t('已取消') }), cancelled: true };
    return done({ ok: false, text: $t('自動剪輯失敗：{0}', e instanceof Error ? e.message : e) });
  } finally {
    stopTick();
    abort = null;
    set({ running: false, label: '', frac: null });
  }
}
