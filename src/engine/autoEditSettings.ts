/** 自動剪輯面板的設定；面板、套用端、AI 工具共用。風格類設定存在 localStorage（跨專案共用） */
import { registerTakes } from './takes';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { RECIPES, type EditPlan, type FxRule, type PlanOptions, type Recipe, type RecipeId } from './autoEdit';
import { STYLES } from './autoEditStyles';
import type { MusicInfo, SectionKind } from './musicAnalysis';
import { registerAutoEditRelink, uid, type AudioClip, type Media, type useStore } from '../store';
import { ITEM_TYPES } from './itemTypes';
import type { Timeline } from './projectDoc';
import { mediaBeats } from './beats';
import { FLAT_SHAPE, type EnergyShape } from './energyShape';
import { trackHistory } from './history';
import type { AutoAnimVariant } from './subjectPop';
import type { BeatEvery } from './trigger';
import type { RuleWhen } from './autoEdit';
import type { SpeedVariant } from './speedRamp';
import { applyTemplate, defaultJoint, filledZone, zoneSeeds, zoneTemplate } from './aeBlocks';
import type { CutoutFix } from './cutoutEdit';
import { isFullCrop, type Crop } from './transform';

type S = ReturnType<typeof useStore.getState>;


/** 面板的設定（見 PERSISTED：哪些存在 localStorage）；清單存「不用的」，新加的素材 / 模組預設就會用到 */
export interface AutoEditSettings {
  /** 要剪的歌（素材庫的音訊 / 影片 + 範圍）；null = 素材庫裡最長的那首整段 */
  song: AeSong | null;
  /** 正在編輯的那一版（「再一版」換掉它的內容；sig 已不使用） */
  lastTake: { id: string; sig: string } | null;
  /** 每一版自動剪輯的內容（自己的一條小時間軸）；主時間軸上的片段用 `Clip.nest` 指向它 */
  takes: AeTake[];
  /** 內建風格 / 自訂（改過）/ 自己存的風格（my:<id>） */
  recipe: StyleKey;
  params: Recipe;
  /** 特效層（選風格時換成風格的那一組；改了之後風格變「自訂」） */
  rules: FxRule[];
  /** 轉場權重：0 = 不用；沒列的 = 1 */
  trWeights: Record<string, number>;
  peak?: { trWeights?: Record<string, number>; trRate?: number; speed?: { variants: (SpeedVariant | string)[]; every: boolean; intensity: number } };
  /** 密度：所有特效層的機率一起乘（1 = 照設定） */
  density: number;
  /** 強度 0..1：特效的主要參數（見 autoEditPools 的 INTENSITY） */
  intensity: number;
  kenBurns: boolean;
  order: PlanOptions['order'];
  /** 'all' = 用素材庫全部（清單上顯示素材庫的每個素材，segs 不用）；'list' = 只用 segs（可以是空的） */
  pick: 'all' | 'list';
  /** 片段清單（從素材分頁拖進來） */
  segs: AeSeg[];
  /** 額外的素材集合（預設集合仍存在 pick / segs） */
  mediaSets?: AeMediaSet[];
  /** 目前版本的預設素材集合 id（未指定 = 'default'） */
  defaultMediaSetId?: string;
  /** 預設素材集合名稱 */
  defaultMediaSetName?: string;
  /** 轉場 / 變速 / 動畫 集合（隨機池與可選池） */
  pools?: AeBlockPool[];
  /** 目前版本的預設集合 id（依種類） */
  defaultPools?: Partial<Record<AePoolKind, string>>;
  canvas?: AeCanvasLayout;
  /** 使用者指定的主角（null = 自動找）；跟專案一起存 */
  lead: AeLead | null;
  /** 使用者調整的能量曲線（控制點的位置 = 整段音樂的比例） */
  shape: EnergyShape;
  /** 主體跳出：去背的圖片跟著節拍進場，揭露拍切到完整圖 */
  popOn: boolean;
  popVariants: AutoAnimVariant[];
  /** 每 32 拍最多幾次 */
  popsPer32: number;
  /** 「文字在主體後面」用的文字（空的 = 不用這種） */
  popText: string;
  /** 跟拍變速：影片片段的播放速度跟著節拍變化 */
  speedOn: boolean;
  speedVariants: (SpeedVariant | string)[];
  /** 每 32 拍最多幾次 */
  speedsPer32: number;
  /** 強度 0..1 */
  speedIntensity: number;
  /** 每個影片鏡頭都套用變速 */
  speedEvery: boolean;
  /** 整體加速（1 = 原速；變速的鏡頭素材用得更快） */
  speedBoost: number;
  /** 分析影片內容（運動量、畫質、原本的剪接點）來挑片段 */
  analyze: boolean;
  /** AI 導演：Gemini 看素材畫面，決定每個素材適合哪些段落、優先度、精彩時間點 */
  director: boolean;
  /** 給 AI 導演的指示 */
  directorNote: string;
  /** 自己存的風格（重設不清掉） */
  myStyles: MyStyle[];
  /** 最近一次的音樂分析（面板的段落條、AI 讀設定用；重設不清掉） */
  /** key = songKey */
  analysis: { key: string; info: MusicInfo } | null;
  /** 最近一次 AI 導演的結果（面板顯示用；重設不清掉） */
  direction: Record<string, { roles: SectionKind[]; weight: number; highlights: number[]; use?: [number, number][]; avoid?: [number, number][]; note: string; pop?: number }> | null;
}
export type StyleKey = RecipeId | 'custom' | `my:${string}`;
export type AeLooseBlock = { kind: 'tr' | 'fx' | 'speed' | 'pop'; value: string; label: string; detachedId?: string; fromZone?: string; fromJoint?: string; fromPool?: string;
  weight?: number; percent?: number; fx?: AeZone['fx'][number]; id: string; x: number; y: number; width?: number };
/** order = 疊放順序（1 = 最下面），點過的物件才有；key 跟 pos 一樣是 `版本:物件` */
export type AeCanvasLayout = { pos?: Record<string, { x: number; y: number }>; size?: Record<string, { w?: number; h?: number }>; loose?: Record<string, AeLooseBlock[]>; order?: Record<string, number> };
/** 自己存的風格：鏡頭節奏、特效層、轉場權重、密度、強度 */
export interface MyStyle { id: string; name: string; params: Recipe; rules: FxRule[]; trWeights: Record<string, number>; density: number; intensity: number; peak?: AutoEditSettings['peak']; zone?: Omit<AeZoneBlocks, 'seeds'>; peakZone?: Omit<AeZoneBlocks, 'seeds'>; joint?: Omit<AeJoint, 'seed'>;
  pools?: AeBlockPool[]; defaultPools?: Partial<Record<AePoolKind, string>>;
  arrangement?: { a: number; b: number; zones: AeZone[]; jointCards?: AeJointCard[]; joints?: Record<string, AeJoint> } }

/** 要剪的歌：素材的 a..b 秒；zones = 分段設定（沒有 = 照段落自動分；[] = 不分段） */
/** 一版自動剪輯：自己的一條小時間軸（時間從 0 開始，0 = 歌的開頭） */
export type AeTake = Timeline & {
  id: string; name: string; duration: number;
  /** 這一版自己的歌 / 編排（切點、指定、分段）：切回這一版時載回來 */
  song?: AeSong;
  /** 這一版自己的風格設定 */
  style?: TakeStyle;
  sets?: TakeSets;
};

export const TAKE_SETS = ['pick', 'segs', 'mediaSets', 'defaultMediaSetId', 'defaultMediaSetName', 'pools', 'defaultPools'] as const satisfies readonly (keyof AutoEditSettings)[];
export type TakeSets = Pick<AutoEditSettings, typeof TAKE_SETS[number]>;
export const setsOf = (s: AutoEditSettings): TakeSets => structuredClone(Object.fromEntries(TAKE_SETS.map((k) => [k, s[k]]))) as TakeSets;
export const emptyTakeSets = (): TakeSets => ({ pick: 'all', segs: [], mediaSets: undefined, defaultMediaSetId: undefined, defaultMediaSetName: undefined, pools: undefined, defaultPools: undefined });
export const setsForNewTake = (s: AutoEditSettings): TakeSets => s.lastTake && s.takes.some((t) => t.id === s.lastTake?.id) ? setsOf(s) : emptyTakeSets();

/** 每一版各自記住的設定（風格、特效層、跳出 / 變速、能量曲線） */
export const TAKE_STYLE = [
  'recipe', 'params', 'rules', 'trWeights', 'peak', 'density', 'intensity', 'kenBurns', 'order',
  'popOn', 'popVariants', 'popsPer32', 'popText', 'speedOn', 'speedVariants', 'speedsPer32', 'speedIntensity', 'speedEvery', 'speedBoost', 'shape',
] as const satisfies readonly (keyof AutoEditSettings)[];
export type TakeStyle = Partial<Pick<AutoEditSettings, typeof TAKE_STYLE[number]>>;
const styleOf = (s: AutoEditSettings): TakeStyle => Object.fromEntries(TAKE_STYLE.map((k) => [k, s[k]])) as TakeStyle;

export interface AeJointCutout {
  mediaId: string;
  time?: number;
  fix?: CutoutFix[];
}

export interface AeJointCard {
  id: string;
  name?: string;
  pop: Record<string, number>;
  speed: Record<string, number>;
  popPoolId?: string;
  speedPoolId?: string;
  cutout?: AeJointCutout;
  cutouts?: (AeJointCutout | null)[];
  locked?: true;
  seed: number;
  zoneId?: string;
}

export const jointCutout = (card: AeJointCard, index: number): AeJointCutout | null =>
  card.cutouts?.[index] ?? (index === 0 && !card.cutouts ? card.cutout : null) ?? null;

export function setJointCutout(card: AeJointCard, index: number, value: AeJointCutout | null): AeJointCard {
  const cutouts = card.cutouts ? [...card.cutouts] : card.cutout ? [card.cutout] : [];
  cutouts[index] = value;
  while (cutouts.length && !cutouts[cutouts.length - 1]) cutouts.pop();
  return { ...card, cutout: cutouts[0] ?? undefined, cutouts: cutouts.length ? cutouts : undefined };
}

export interface AeSong { mediaId: string; a: number; b: number; blockVersion?: 1; zones?: AeZone[]; joints?: Record<string, AeJoint>; jointCards?: AeJointCard[]; lockedEntrances?: number[]; board?: AeBoard; plan?: EditPlan }

export interface AeJoint {
  on: boolean;
  pop: Record<string, number>;
  speed: Record<string, number>;
  locked?: true;
  seed: number;
}

export interface AeZoneBlocks {
  cuts: { mode: 'beats' | 'energy' | 'drum'; beats?: number; jitter: number };
  tr: { w: Record<string, number>; rate: number; beats?: number };
  speed: { w: Record<string, number>; rate: number; intensity: number };
  fx: { moduleId: string; when: RuleWhen; every?: BeatEvery; chance: number }[];
  locks?: string[];
  seeds: { cuts: number; tr: number; speed: number; fx: number; shots: number };
}

export interface AeBoard {
  n: number;
  shots: { b0: number; mediaId: string; in?: number; focus?: { t: number; x: number; y: number; w: number; h: number }; speedShift?: number }[];
  /** Additional user-placed cuts in beat coordinates. */
  cuts?: number[];
  /** 平均切開過的範圍（拍）：範圍內只用手動切點，不再自動加切點 */
  fixedRanges?: [number, number][];
  locks?: string[];
}

/** 分段：歌的 t0..t1 秒（吸附在拍上、不重疊），每個欄位存獨立設定。 */
export interface AeZone {
  id: string; t0: number; t1: number;
  /** Another zone supplies this segment's block settings; shot rerolls stay local. */
  groupId?: string;
  name?: string;
  cuts: AeZoneBlocks['cuts'];
  tr: AeZoneBlocks['tr'];
  speed: AeZoneBlocks['speed'];
  fx: AeZoneBlocks['fx'];
  locks?: string[];
  seeds: AeZoneBlocks['seeds'];
  mediaSetId?: string;
  poolIds?: Partial<Record<'tr' | 'speed', string>>;
  unlinked?: boolean;
  prompt?: string;
}

/** 指定的主角：臉的特徵（SFace 128 維）+ 臉部縮圖（data URL） */
export interface AeLead { emb: number[]; thumb: string; /** 只有別人的片段也用（追蹤、推近照樣只對主角） */ mixed?: true }

/** 指定片段：影片的 a..b 秒（圖片 a = b = 0 = 整張） */
export type AeFocusPoint = { t: number; x: number; y: number; w: number; h: number };
export interface AeSeg { id: string; mediaId: string; a: number; b: number; /** 使用者取的名稱（沒有 = 素材名稱） */ name?: string; /** 裁切框（沒有 = 整個畫面） */ crop?: Crop; /** 這個素材片段可重用的對焦點，t 相對片段開頭 */ focuses?: AeFocusPoint[] }

export type AePoolKind = 'tr' | 'speed' | 'pop';

export interface AeBlockPool {
  id: string;
  kind: AePoolKind;
  name: string;
  w: Record<string, number>;
}

export interface AeMediaSet {
  id: string;
  name: string;
  pick: 'all' | 'list';
  segs: AeSeg[];
  order?: PlanOptions['order'];
  analyze?: boolean;
  lead?: AeLead | null;
}

/** 整段（影片 0..長度、圖片 0..0） */
export const wholeSeg = (m: Media, id: string): AeSeg => ({ id, mediaId: m.id, a: 0, b: m.kind === 'video' ? m.duration : 0 });

/**
 * 自動剪輯用的素材：指定片段 = 虛擬素材（id 不同、duration = 片段長度、from = 在原素材的起點、srcId = 原素材）。
 * 編排器、抽樣、AI 導演都把它當一般素材；套用成時間軸片段時才換回原素材 + 加上 from。
 */
export type Footage = Media & { from?: number; srcId?: string; focuses?: AeFocusPoint[]; /** 只用畫面的這一塊（分析結果換到框內座標；放上時間軸時放大位移成只看得到框內） */ crop?: Crop };

/** 單一素材集合的可用素材 */
export function mediaSetFootage(s: S, set: Pick<AeMediaSet, 'pick' | 'segs'>): Footage[] {
  const lib = footage(s);
  if (set.pick !== 'list') return lib;
  const out: Footage[] = [];
  for (const g of set.segs) {
    const m = lib.find((x) => x.id === g.mediaId);
    if (!m) continue;
    if (m.kind !== 'video') {
      if (!out.some((x) => x.id === m.id)) out.push(m);
      continue;
    }
    const a = Math.max(0, Math.min(g.a, m.duration)), b = Math.max(a, Math.min(g.b, m.duration));
    if (b - a < 0.2) continue;
    out.push({ ...m, id: `${m.id}@${g.id}`, srcId: m.id, from: a, duration: b - a, name: m.name, focuses: g.focuses, ...(isFullCrop(g.crop) ? {} : { crop: g.crop }) });
  }
  return out;
}

/** 這次要剪的素材：預設集合（有指定片段就用片段，沒有就用素材庫） */
export function aeFootage(s: S, st: AutoEditSettings): Footage[] {
  return mediaSetFootage(s, st);
}

/** 所有素材集合用到的素材聯集（預先抽樣 / 分析用） */
export function allAeFootage(s: S, st: AutoEditSettings): Footage[] {
  const sets: Pick<AeMediaSet, 'pick' | 'segs'>[] = [st, ...(st.mediaSets ?? [])];
  const seen = new Set<string>();
  const out: Footage[] = [];
  for (const set of sets) {
    for (const f of mediaSetFootage(s, set)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push(f);
    }
  }
  return out;
}

export function resolveMediaSet(st: AutoEditSettings, id?: string): AeMediaSet {
  if (id && id !== 'default') {
    const found = st.mediaSets?.find((s) => s.id === id);
    if (found) return found;
  }
  return { id: 'default', name: '素材', pick: st.pick, segs: st.segs, order: st.order };
}

export const poolsOfKind = (st: Pick<AutoEditSettings, 'pools'>, kind: AePoolKind): AeBlockPool[] =>
  (st.pools ?? []).filter((p) => p.kind === kind);

export function resolvePool(st: Pick<AutoEditSettings, 'pools' | 'defaultPools'>, kind: AePoolKind, id?: string): AeBlockPool | undefined {
  const list = poolsOfKind(st, kind);
  if (!list.length || id === 'custom') return undefined;
  if (id) {
    const found = list.find((p) => p.id === id);
    if (found) return found;
  }
  const defId = st.defaultPools?.[kind];
  return (defId ? list.find((p) => p.id === defId) : undefined) ?? list[0];
}

export function poolWeights(st: Pick<AutoEditSettings, 'pools' | 'defaultPools'>, kind: AePoolKind,
  id: string | undefined, own: Record<string, number>, exact = false): Record<string, number> {
  const pool = id && id !== 'custom' ? exact
    ? poolsOfKind(st, kind).find((p) => p.id === id)
    : resolvePool(st, kind, id) : undefined;
  return pool?.w ?? own;
}

/** 轉場的權重：沒列到的用 '*'（風格只用一個轉場時 = 0），都沒有 = 1 */
export const trWeight = (w: Record<string, number>, id: string) => w[id] ?? w['*'] ?? 1;

/** 風格的特效層 + 轉場權重（複製一份，面板改了不會動到內建的） */
export const styleFields = (id: RecipeId): Pick<AutoEditSettings, 'rules' | 'trWeights'> =>
  ({ rules: structuredClone(STYLES[id].rules), trWeights: { ...STYLES[id].trWeights } });

/** 選風格：鏡頭節奏、特效層、轉場權重都換成風格的；穩關閉變速，速度感加強變速。 */
export function styleSettings(id: RecipeId): Partial<AutoEditSettings> {
  const sp = STYLES[id].speed;
  return { recipe: id, params: { ...RECIPES[id] }, ...styleFields(id), peak: STYLES[id].peak ? structuredClone(STYLES[id].peak) : undefined,
    speedOn: id !== 'calm', speedVariants: ['beatPulse'], speedEvery: false,
    speedsPer32: sp?.per32 ?? 2, speedIntensity: sp?.intensity ?? 0.5, speedBoost: 1 };
}

/** 選自己的風格 */
export function myStyleSettings(m: MyStyle): Partial<AutoEditSettings> {
  const st = useAutoEdit.getState();
  const ids = new Set((st.pools ?? []).map((pool) => pool.id));
  const added = m.pools?.filter((pool) => !ids.has(pool.id)) ?? [];
  const missingDefaults = Object.entries(m.defaultPools ?? {}).filter(([kind]) => !st.defaultPools?.[kind as AePoolKind]);
  return { recipe: `my:${m.id}`, params: { ...m.params }, rules: structuredClone(m.rules), trWeights: { ...m.trWeights }, peak: m.peak ? structuredClone(m.peak) : undefined, density: m.density, intensity: m.intensity,
    ...(added.length ? { pools: [...(st.pools ?? []), ...structuredClone(added)] } : {}),
    ...(missingDefaults.length ? { defaultPools: { ...st.defaultPools, ...Object.fromEntries(missingDefaults) } } : {}) };
}

/** 把目前的設定存成自己的風格（同名 = 覆蓋），並選中它 */
export function saveMyStyle(name: string) {
  const st = useAutoEdit.getState();
  const nm = name.trim();
  if (!nm) return;
  const old = st.myStyles.find((x) => x.name === nm);
  const song = st.song;
  const zones = song ? lastTake.zones().list : [];
  const m: MyStyle = {
    id: old?.id ?? uid(), name: nm, params: { ...st.params }, rules: structuredClone(st.rules), trWeights: { ...st.trWeights },
    density: st.density, intensity: st.intensity, peak: st.peak ? structuredClone(st.peak) : undefined,
    ...(st.pools?.length ? { pools: structuredClone(st.pools) } : {}),
    ...(st.defaultPools ? { defaultPools: { ...st.defaultPools } } : {}),
    ...(song && zones.length ? { arrangement: { a: song.a, b: song.b, zones: structuredClone(zones),
      ...(song.jointCards ? { jointCards: structuredClone(song.jointCards) } : {}),
      ...(song.joints ? { joints: structuredClone(song.joints) } : {}) } } : {}),
  };
  st.set({ myStyles: old ? st.myStyles.map((x) => (x.id === m.id ? m : x)) : [...st.myStyles, m], recipe: `my:${m.id}` });
}

/** Fit a saved arrangement to the current song while leaving its music and footage selection in place. */
export function linkTemplateEntrances(song: AeSong, zones: AeZone[], popVariants: AutoAnimVariant[], force = false): AeSong {
  if (song.jointCards && !force) return song;
  const makeCard = (zone: AeZone) => {
    const joint = song.joints?.[zone.id] ?? defaultJoint(popVariants, true);
    return { id: uid(), zoneId: force || joint.on ? zone.id : undefined, locked: joint.locked,
      pop: structuredClone(joint.pop), speed: structuredClone(joint.speed), seed: joint.seed };
  };
  if (force) {
    const cards = (song.jointCards ?? []).map((card) => {
      const index = zones.findIndex((zone) => zone.id === card.zoneId);
      return index > 0 && song.lockedEntrances?.includes(index) ? { ...card, zoneId: undefined } : card;
    });
    const added: AeJointCard[] = [];
    zones.slice(1).forEach((zone, index) => {
      if (!song.lockedEntrances?.includes(index + 1) && !cards.some((card) => card.zoneId === zone.id)) added.push(makeCard(zone));
    });
    return { ...song, jointCards: [...cards, ...added] };
  }
  return { ...song, jointCards: zones.slice(1).filter((_, index) => !song.lockedEntrances?.includes(index + 1)).map(makeCard) };
}

export function songFromTemplate(style: MyStyle, song: AeSong): AeSong {
  const saved = style.arrangement;
  if (!saved?.zones.length) return song;
  const scale = (time: number) => song.a + (time - saved.a) / Math.max(.001, saved.b - saved.a) * (song.b - song.a);
  const ids = new Map(saved.zones.map((zone) => [zone.id, uid()]));
  const zones = saved.zones.map((zone) => {
    const { mediaSetId: _media, ...rest } = zone;
    return { ...structuredClone(rest), id: ids.get(zone.id)!, t0: scale(zone.t0), t1: scale(zone.t1),
      groupId: zone.groupId ? ids.get(zone.groupId) : undefined, seeds: zoneSeeds() };
  });
  const jointCards = [...(song.jointCards?.filter((card) => !card.zoneId) ?? []),
    ...(saved.jointCards?.map((card) => ({ ...structuredClone(card), id: uid(),
      zoneId: card.zoneId ? ids.get(card.zoneId) : undefined, seed: zoneSeeds().cuts })) ?? [])];
  const joints = saved.joints ? Object.fromEntries(Object.entries(saved.joints).flatMap(([id, joint]) => {
    const target = ids.get(id);
    return target ? [[target, { ...structuredClone(joint), seed: zoneSeeds().cuts }]] : [];
  })) : undefined;
  return linkTemplateEntrances({ ...song, zones, joints, jointCards,
    board: song.board ? { n: song.board.n, shots: [] } : undefined, plan: undefined },
  zones, useAutoEdit.getState().popVariants, true);
}

/** Save one zone as a reusable style template. The current style supplies the
 * non-zone fields and the zone supplies the editable block rows. */
export function saveZoneStyle(name: string, zone: AeZone) {
  saveMyStyle(name);
  const st = useAutoEdit.getState();
  const id = st.recipe.startsWith('my:') ? st.recipe.slice(3) : '';
  const filled = filledZone(zone, zoneTemplate(st));
  const { seeds: _seeds, id: _id, t0: _t0, t1: _t1, ...rest } = filled;
  st.set({ myStyles: st.myStyles.map((s) => s.id === id ? { ...s, zone: {
    cuts: structuredClone(rest.cuts), tr: structuredClone(rest.tr as AeZoneBlocks['tr']),
    speed: structuredClone(rest.speed), fx: structuredClone(rest.fx), locks: [],
  } } : s) });
}

/** Copy the selected style into every zone, retaining locked cells and rows. */
export function applyStyleToZones(levelOf: (zone: AeZone) => 0 | 1 | 2 = () => 1) {
  const st = useAutoEdit.getState(), song = st.song;
  if (!song?.zones) return;
  st.set({ song: { ...song, zones: song.zones.map((z) => applyTemplate(z, zoneTemplate(st, levelOf(z)), song.board?.locks)) } });
}

export function renameMyStyle(id: string, name: string) {
  const st = useAutoEdit.getState();
  const nm = name.trim();
  if (nm) st.set({ myStyles: st.myStyles.map((x) => (x.id === id ? { ...x, name: nm } : x)) });
}

/** 刪掉自己的風格；正在用的話設定留著、變成「自訂」 */
export function deleteMyStyle(id: string) {
  const st = useAutoEdit.getState();
  st.set({ myStyles: st.myStyles.filter((x) => x.id !== id), ...(st.recipe === `my:${id}` ? { recipe: 'custom' as const } : {}) });
}

const DEFAULTS = (): Omit<AutoEditSettings, 'analysis' | 'direction' | 'myStyles'> => ({
  song: null, lastTake: null, takes: [], pick: 'all', segs: [], lead: null,
  mediaSets: undefined, defaultMediaSetId: undefined, defaultMediaSetName: undefined,
  pools: undefined, defaultPools: undefined, canvas: undefined,
  recipe: 'rhythm', params: { ...RECIPES.rhythm }, ...styleFields('rhythm'), peak: undefined, density: 1, intensity: 0.5,
  kenBurns: true, order: 'library', analyze: true, director: false, directorNote: '', shape: FLAT_SHAPE(),
  popOn: true, popVariants: ['step'], popsPer32: 1, popText: '',
  speedOn: true, speedVariants: ['beatPulse'], speedsPer32: 2, speedIntensity: 0.5, speedEvery: false, speedBoost: 1,
});
/** 存在 localStorage 的欄位（個人口味）；音樂、範圍、素材勾選、能量曲線跟專案 / 歌曲有關，不存 */
const PERSISTED = [
  'recipe', 'params', 'rules', 'trWeights', 'peak', 'density', 'intensity', 'kenBurns', 'order',
  'popOn', 'popVariants', 'popsPer32', 'popText', 'speedOn', 'speedVariants', 'speedsPer32', 'speedIntensity', 'speedEvery', 'speedBoost',
  'analyze', 'director', 'directorNote', 'myStyles',
] as const satisfies readonly (keyof AutoEditSettings)[];
const STYLE_DEFAULT_KEYS = PERSISTED.filter((k) => k !== 'myStyles' && k !== 'analyze' && k !== 'director' && k !== 'directorNote');

export const useAutoEdit = create<AutoEditSettings & { set(p: Partial<AutoEditSettings>): void; reset(): void; resetStyle(): void }>()(
  persist(
    (set) => ({
      ...DEFAULTS(),
      myStyles: [],
      analysis: null,
      direction: null,
      set: (p) => set((state) => {
        if (p.song) p = { ...p, song: { ...p.song, blockVersion: 1 } };
        if (!p.song?.board || !state.song || songKey(p.song) === songKey(state.song)) return p;
        return { ...p, song: { ...p.song, board: undefined, plan: undefined } };
      }),
      reset: () => set(DEFAULTS()),
      resetStyle: () => set(Object.fromEntries(STYLE_DEFAULT_KEYS.map((k) => [k, DEFAULTS()[k]])) as Partial<AutoEditSettings>),
    }),
    {
      name: 'ybeat-autoedit',
      partialize: (s) => Object.fromEntries(PERSISTED.map((k) => [k, s[k]])) as Partial<AutoEditSettings>,
      merge: (persisted, current) => {
        const saved = persisted as Partial<AutoEditSettings> | null;
        return { ...current, ...Object.fromEntries(PERSISTED.filter((key) => saved && Object.prototype.hasOwnProperty.call(saved, key))
          .map((key) => [key, saved![key]])) };
      },
    },
  ),
);


registerTakes(() => useAutoEdit.getState().takes, (takes) => useAutoEdit.setState({ takes }));

const relinkFootageId = (id: string, oldId: string, newId: string) => id === oldId ? newId : id.startsWith(`${oldId}@`) ? `${newId}${id.slice(oldId.length)}` : id;
const relinkSong = (song: AeSong | null | undefined, oldId: string, newId: string): AeSong | null | undefined => song && ({ ...song,
  mediaId: song.mediaId === oldId ? newId : song.mediaId,
  jointCards: song.jointCards?.map((card) => ({ ...card,
    cutout: card.cutout && { ...card.cutout, mediaId: relinkFootageId(card.cutout.mediaId, oldId, newId) },
    cutouts: card.cutouts?.map((cutout) => cutout && { ...cutout, mediaId: relinkFootageId(cutout.mediaId, oldId, newId) }),
  })),
  board: song.board && { ...song.board,
    shots: song.board.shots.map((x) => ({ ...x, mediaId: relinkFootageId(x.mediaId, oldId, newId) })),
  },
  plan: song.plan && { ...song.plan,
    shots: song.plan.shots.map((x) => ({ ...x, mediaId: relinkFootageId(x.mediaId, oldId, newId) })),
    pops: song.plan.pops.map((x) => ({ ...x,
      mediaId: relinkFootageId(x.mediaId, oldId, newId),
      revealMediaId: x.revealMediaId ? relinkFootageId(x.revealMediaId, oldId, newId) : x.revealMediaId,
      ...(x.extraMediaIds ? { extraMediaIds: x.extraMediaIds.map((id) => relinkFootageId(id, oldId, newId)) } : {}),
      cutoutEdit: x.cutoutEdit && { ...x.cutoutEdit, mediaId: relinkFootageId(x.cutoutEdit.mediaId, oldId, newId) },
      cutoutEdits: x.cutoutEdits?.map((edit) => edit && { ...edit, mediaId: relinkFootageId(edit.mediaId, oldId, newId) }),
    })),
  },
});
registerAutoEditRelink((oldId, newId) => {
  const ae = useAutoEdit.getState();
  useAutoEdit.setState({
    segs: ae.segs.map((g) => g.mediaId === oldId ? { ...g, mediaId: newId } : g),
    mediaSets: ae.mediaSets?.map((ms) => ({ ...ms, segs: ms.segs.map((g) => g.mediaId === oldId ? { ...g, mediaId: newId } : g) })),
    song: relinkSong(ae.song, oldId, newId) ?? null,
    takes: ae.takes.map((t) => ({ ...t,
      sets: t.sets && { ...t.sets, segs: t.sets.segs.map((g) => g.mediaId === oldId ? { ...g, mediaId: newId } : g),
        mediaSets: t.sets.mediaSets?.map((ms) => ({ ...ms, segs: ms.segs.map((g) => g.mediaId === oldId ? { ...g, mediaId: newId } : g) })) },
      clips: t.clips.map((c) => ITEM_TYPES.clip.relinkMedia(c, oldId, newId)),
      audios: t.audios.map((a) => ITEM_TYPES.audio.relinkMedia(a, oldId, newId)),
      anims: t.anims.map((a) => ITEM_TYPES.anim.relinkMedia(a, oldId, newId)),
      song: relinkSong(t.song, oldId, newId) ?? undefined,
    })),
  });
});

// 面板設定可以 Ctrl+Z（必須先於 takes 同步訂閱，否則巢狀 setState 會把新狀態記成復原起點）
trackHistory(
  'autoEdit',
  useAutoEdit,
  ({ analysis: _a, direction: _d, director: _dr, canvas, set: _s, reset: _r, resetStyle: _rs, ...rest }) =>
    ({ ...rest, canvasPos: canvas?.pos, canvasSize: canvas?.size, canvasLoose: canvas?.loose }) as Record<string, unknown>,
  (v) => {
    const { canvasPos, canvasSize, canvasLoose, ...rest } = v;
    const current = useAutoEdit.getState().canvas;
    const pos = canvasPos as AeCanvasLayout['pos'];
    const size = canvasSize as AeCanvasLayout['size'];
    const loose = canvasLoose as AeCanvasLayout['loose'];
    useAutoEdit.setState({ ...rest, canvas: current || pos || size || loose ? { ...current, pos, size, loose } : undefined } as Partial<AutoEditSettings>);
  },
);

// 正在編輯的那一版：歌 / 編排 / 風格改了就記到那一版（切到別版、載入專案時不算）
useAutoEdit.subscribe((s, p) => {
  const id = s.lastTake?.id;
  if (!id || s.lastTake !== p.lastTake) return;
  if (s.song === p.song && TAKE_STYLE.every((k) => s[k] === p[k]) && TAKE_SETS.every((k) => s[k] === p[k])) return;
  if (!s.takes.some((t) => t.id === id)) return;
  useAutoEdit.setState({ takes: s.takes.map((t) => t.id === id ? { ...t, song: s.song ?? undefined, style: styleOf(s), sets: setsOf(s) } : t) });
});

/** 切到某一版編輯：載回那一版的歌 / 編排 / 風格 */
export function openTake(id: string) {
  const take = useAutoEdit.getState().takes.find((t) => t.id === id);
  if (!take) return;
  // 直接 setState：set() 換歌時會清掉編排，這裡要原封不動載回來
  // 還沒記過的版本（這個功能之前產生的）：歌照目前的，編排清掉重算，不要拿別版的切點來顯示
  const cur = useAutoEdit.getState().song;
  const song = take.song ?? (cur ? { ...cur, board: undefined, plan: undefined } : null);
  useAutoEdit.setState({ lastTake: { id, sig: '' }, song, ...emptyTakeSets(), ...structuredClone(take.sets ?? {}), ...(take.style ? structuredClone(take.style) : {}) });
}

/** 上一版還能不能被「再一版」換掉、目前的分段（autoEditApply 設定；給 AI 工具看，避免 import 循環） */
export const lastTake = { replaceable: () => false, zones: (): { auto: boolean; list: AeZone[] } => ({ auto: true, list: [] }) };

/** 可以當歌的素材：有節拍的音訊 / 影片；音訊排前面，再來長的排前面 */
export function songMedia(s: S): Media[] {
  return s.media
    .filter((m) => !m.missing && (m.kind === 'audio' || m.kind === 'video') && (mediaBeats(m)?.beats.length ?? 0) >= 8)
    .sort((a, b) => Number(b.kind === 'audio') - Number(a.kind === 'audio') || b.duration - a.duration);
}

/** 這次要剪的歌：指定的（素材還在）或素材庫裡第一首的整段；範圍夾在素材長度內 */
export function aeSong(s: S, st: Pick<AutoEditSettings, 'song'>): AeSong | null {
  const list = songMedia(s);
  const m = st.song && list.find((x) => x.id === st.song!.mediaId);
  if (m) {
    const a = Math.max(0, Math.min(st.song!.a, m.duration)), b = Math.max(a, Math.min(st.song!.b, m.duration));
    return { ...st.song!, a, b };
  }
  return list[0] ? { mediaId: list[0].id, a: 0, b: list[0].duration } : null;
}

/** 面板顯示的分析是哪一首歌、哪一段（跟 songClip 放上去的片段算法一樣） */
export const songKey = (song: Pick<AeSong, 'mediaId' | 'a' | 'b'>) => `${song.mediaId}:${song.a}:${song.b - song.a}`;
/** 歌放上時間軸的音訊片段（start = 時間軸秒數） */
export const songClip = (song: AeSong, start: number, id: string, take?: string): AudioClip => ({
  id, mediaId: song.mediaId, trackId: id, start, duration: song.b - song.a, in: song.a, volume: 1, fadeIn: 0, fadeOut: 0, rate: 1, ...(take ? { take } : {}),
});

/** 可以拿來剪的素材（影片 / 圖片，素材庫順序） */
export const footage = (s: S): Media[] => s.media.filter((m) => !m.missing && !m.hidden && (m.kind === 'video' || m.kind === 'image'));

