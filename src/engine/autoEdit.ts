import type { MusicInfo } from './musicAnalysis';
import { banned, bestIn, faceIn, freeRoom, type FaceBox, type MediaInfo, type Span } from './mediaAnalysis';
import type { SectionKind } from './musicAnalysis';
import { POP_VARIANTS, type AutoAnimVariant, type PlanPop, type PopVariant } from './subjectPop';
import { COMBO_IDS, comboBeats, isCombo } from './animCombos';
import { beatTimeF, boostSpeed, speedCurve, speedFocus, type PlanSpeed, type SpeedVariant } from './speedRamp';
import type { BeatEvery } from './trigger';
import type { AudioDrive, FxItem } from '../store';
import type { CutoutEdit } from './cutoutEdit';
import { extrapolateBeatTime } from './beats';
import { BUILTIN_MODULES } from '../modules/builtin';
import { getRemapFn } from './remap';
import { parseParams, resolveParams, type ParamValues } from './params';
import { curveToKeys, parseCurve } from './remapCurve';
import { evalKeys } from './keyframes';

export interface Recipe {
  id: string;
  beatsPerShot: [number, number, number];
  jitter: number;
  transitionRate: number;
  sectionTransitionRate: number;
  accentsPer32: number;
  minShotSec: number;
  maxShotSec: number;
  /** 一般切點的轉場拍數；段落與 drop 加倍。 */
  transitionBeats: number;
}
export type RecipeId = 'calm' | 'rhythm' | 'hype' | 'velocity' | 'glitch' | 'flash' | 'burst';
export const RECIPES: Record<RecipeId, Recipe> = {
  calm: { id: 'calm', beatsPerShot: [8, 4, 4], jitter: 0.1, transitionRate: 0.25, sectionTransitionRate: 0.6, accentsPer32: 0.5, minShotSec: 1.2, maxShotSec: 8, transitionBeats: 1 },
  rhythm: { id: 'rhythm', beatsPerShot: [4, 2, 1], jitter: 0, transitionRate: 0, sectionTransitionRate: 1, accentsPer32: 2, minShotSec: 0.18, maxShotSec: 6, transitionBeats: 0.35 },
  hype: { id: 'hype', beatsPerShot: [2, 1, 1], jitter: 0, transitionRate: 0, sectionTransitionRate: 1, accentsPer32: 4, minShotSec: 0.18, maxShotSec: 4, transitionBeats: 0.35 },
  velocity: { id: 'velocity', beatsPerShot: [2, 1, 1], jitter: 0, transitionRate: 0, sectionTransitionRate: 1, accentsPer32: 0, minShotSec: 0.18, maxShotSec: 4, transitionBeats: 0.35 },
  glitch: { id: 'glitch', beatsPerShot: [4, 2, 1], jitter: 0, transitionRate: 0, sectionTransitionRate: 1, accentsPer32: 0, minShotSec: 0.18, maxShotSec: 5, transitionBeats: 0.35 },
  flash: { id: 'flash', beatsPerShot: [4, 2, 1], jitter: 0, transitionRate: 0, sectionTransitionRate: 1, accentsPer32: 0, minShotSec: 0.18, maxShotSec: 5, transitionBeats: 0.35 },
  burst: { id: 'burst', beatsPerShot: [4, 2, 1], jitter: 0, transitionRate: 0, sectionTransitionRate: 1, accentsPer32: 2, minShotSec: 0.18, maxShotSec: 6, transitionBeats: 0.35 },
};
/** strength：0 柔和，1 強烈；weight：相對出現機會（沒有 = 1，0 = 不用）。 */
export interface TransitionOpt { id: string; strength: number; weight?: number }

/** 特效層的時機：每 N 拍 / 剪接點 / 重音 / drop / 整個段落 */
export type RuleWhen = 'beat' | 'cut' | 'accent' | 'drop' | 'section';
/** 衝突組：同一時間每組只留一個；ambient（顆粒、黑邊…）可以跟任何東西疊 */
export type FxGroup = 'zoom' | 'shake' | 'flash' | 'glitch' | 'color' | 'ambient' | 'other';
/** 特效層（風格的一部分；面板編輯、存在 localStorage） */
export interface FxRule {
  id: string;
  /** 特效模組或「我的組合」的 id */
  moduleId: string;
  on: boolean;
  when: RuleWhen;
  /** when = beat：每幾拍 */
  every?: BeatEvery;
  /** 用在哪幾種能量（0 低、1 中、2 高） */
  levels: (0 | 1 | 2)[];
  /** 每個時機點出現的機率 0..1 */
  chance: number;
  /** when = accent / drop：方塊長幾拍（沒有 = 1；衝擊型特效套用時會再縮成模組的長度） */
  beats?: number;
  /** 參數自己的訊號（例如隨機強度的閃白）；有的話這層當氛圍，跟什麼都能疊 */
  drive?: Record<string, AudioDrive>;
}
/** 給編排器的特效層：套用端已經算好組別、是不是衝擊型、參數（強度）、機率（乘過密度） */
export interface RuleOpt extends Omit<FxRule, 'on'> {
  seed?: number;
  group: FxGroup;
  hit: boolean;
  params?: Record<string, number | boolean>;
  /** 分段自己的特效層：只在這個拍號範圍 [b0, b1) 裡出現，不受分段的 fxRate 影響 */
  span?: [number, number];
  /** 放在第幾條特效軌（沒有 = 在 rules 裡的索引） */
  lane?: number;
}
/**
 * 分段（拍號 [b0, b1)）：這段裡的設定蓋過風格；沒寫的欄位 = 照風格。
 * transitions：null = 不用轉場、陣列 = 只用這些；fxRate = 風格的特效層在這段的機率倍數（0 = 不出現）
 */
export interface PlanZone {
  b0: number; b1: number;
  cuts?: { mode: 'beats' | 'energy' | 'drum'; beats?: number; jitter: number };
  speedBlock?: { w: Record<string, number>; rate: number; intensity: number };
  seed?: { cuts: number; tr: number; speed: number; fx: number; shots: number };
  transitionBeats?: number;
  manual?: boolean;
  transitions?: TransitionOpt[] | null;
  transitionRate?: number;
  fxRate?: number;
  beatsPerShot?: number;
  mediaIds?: string[];
  order?: PlanOptions['order'];
  noPop?: true;
  noSpeed?: true;
}
/** 計畫裡的觸發（套用成 FxItem.trigger）；chance < 1 = 只在挑中的時機點觸發 */
export type PlanTrigger = { kind: 'beat'; every: BeatEvery; chance?: number; seed?: number } | { kind: 'cut'; chance?: number; seed?: number };
/** hit 為單點；everyBeat 為逐拍觸發；其餘為持續型。 */
export interface AccentOpt { id: string; hit: boolean; everyBeat?: boolean; mood: 'calm' | 'any' | 'intense'; beats?: number }
export interface AnimPresetMeta {
  beats: number;
  needSubject: boolean;
  needReveal: boolean;
  subjectCount: number;
  selfContained: boolean;
  mediaId?: string;
}

export interface PlanOptions {
  transitions: TransitionOpt[];
  accents: AccentOpt[];
  dropHit: string | null;
  kenBurns: boolean;
  /** library = 清單順序（每 3 個一組小洗牌）；shuffle = 每輪全部洗牌、依適合度挑；bag = 每輪洗牌後照順序用完（同一支影片的片段盡量分開） */
  order: 'library' | 'shuffle' | 'bag';
  /** at = 使用者標的副歌開頭（拍號）：有的話只在這些地方跳出，不看次數上限 */
  pops?: { variants: AutoAnimVariant[]; per32: number; text?: string; at?: number[];
    /** 前幾版用過的種類（新的在後）：先輪到還沒出現過的，勾的每一種都會輪到 */
    recent?: AutoAnimVariant[];
    /** 前幾版用過的主體 / 揭露畫面（素材 id，新的在後）：這一版先換別的 */
    recentMedia?: string[];
    /** 「我的動畫」範本資訊 */
    presets?: Record<string, AnimPresetMeta> };
  /** every = 每個影片鏡頭都套用（不看次數、間隔）；boost = 整體加速（素材用掉的倍數，1 = 不加速） */
  speed?: { variants: (SpeedVariant | string)[]; per32: number; intensity: number; every?: boolean; boost?: number };
  peak?: { trWeights?: Record<string, number>; trRate?: number; speed?: { variants: (SpeedVariant | string)[]; every: boolean; intensity: number } };
  /** 可用的變速模組程式碼（自訂變速模組） */
  remaps?: Record<string, { id: string; code: string }>;
  /** 特效層（依清單順序；同優先度時前面的贏） */
  rules?: RuleOpt[];
  /** 分段（不重疊）；分段的頭尾一定是剪接點 */
  zones?: PlanZone[];
  /** Controls events at the start of a zone (the first zone has no joint). */
  joints?: { b: number; on: boolean; pop: Record<string, number>;
    speed: Record<string, number>; seed: number;
    cutoutMediaId?: string; cutoutEdit?: CutoutEdit;
    cutoutMediaIds?: (string | null)[]; cutoutEdits?: (CutoutEdit | null)[] }[];
  /** 上一版鎖住的範圍（拍號 [b0, b1)）：shots = 不排鏡頭、跳出、變速（鎖住的片段在那裡）；fx = 不疊特效 */
  locked?: { shots: [number, number][]; fx: [number, number][] };
}
export const DEFAULT_OPTIONS: PlanOptions = {
  transitions: [
    { id: 'tr-crossfade', strength: 0.1 }, { id: 'tr-blur', strength: 0.2 },
    { id: 'tr-luma', strength: 0.25 }, { id: 'tr-push', strength: 0.55 },
    { id: 'tr-zoomblur', strength: 0.75 }, { id: 'tr-whip', strength: 0.8 },
    { id: 'tr-rgbsplit', strength: 0.8 }, { id: 'tr-shake', strength: 0.85 },
    { id: 'tr-crashzoom', strength: 0.9 }, { id: 'tr-flash', strength: 1 },
  ],
  accents: [
    { id: 'fx-letterbox', hit: false, mood: 'any', beats: 6 },
    { id: 'fx-zoompulse', hit: false, everyBeat: true, mood: 'intense' },
    { id: 'fx-crashzoom', hit: true, mood: 'any' },
    { id: 'fx-shake', hit: true, mood: 'intense' },
    { id: 'fx-rgb', hit: false, mood: 'intense', beats: 2 },
    { id: 'fx-glitch', hit: false, mood: 'intense', beats: 2 },
    { id: 'fx-bw', hit: false, mood: 'calm', beats: 4 },
  ],
  dropHit: 'fx-flash', kenBurns: true, order: 'library',
};
export interface PlanMedia {
  id: string; kind: 'video' | 'image'; duration: number;
  focuses?: { t: number; x: number; y: number; w: number; h: number }[];
  /** 影片取樣分析。 */
  info?: MediaInfo;
  /** 適合的樂段。 */
  roles?: SectionKind[];
  /** 素材優先度。 */
  weight?: number;
  /** 影片亮點秒數。 */
  highlights?: number[];
  /** 影片裡一定不能用的範圍（AI 導演說要避開的、只有別人的）。 */
  ban?: Span[];
  /** 影片的某一格（當成圖片）：只拿來做主體跳出，揭露那一拍接著播那支影片；不進一般的輪播。 */
  popOnly?: true;
  /** popOnly 那一格出自哪支影片。 */
  srcId?: string;
  /** 主角的臉出現的取樣點（素材時間；圖片 t = 0）。 */
  leadPts?: { t: number; x: number; y: number; w: number; h: number }[];
  /** 認不太出來、但同框裡最像主角的臉（只拿來決定追誰）。 */
  leadNear?: { t: number; x: number; y: number; w: number; h: number }[];
  /** 有主角（指定的或自動找到的）：沒取樣到主角的鏡頭不追別人的臉 */
  leadKnown?: true;
  /** 整個素材平均有多少人（0..1；圖片 = 那一張）。 */
  people?: number;
  /** 圖片裡最大的臉。 */
  face?: FaceBox | null;
  /** 圖片主體構圖。 */
  /** ok = 主體整個在畫面裡；loose = 只碰到下緣（只能做剪影窗 / 主體挖洞） */
  pop?: { ok: boolean; loose?: boolean; centered: boolean; cx: number; cy: number; path?: string };
  /** AI 導演評估的主體跳出適合度，範圍 0 至 1。 */
  popSuit?: number;
}
export interface KenBurns { from: { scale: number; x: number; y: number }; to: { scale: number; x: number; y: number } }
export interface PlanTransition { moduleId: string; beats: number }
/**
 * face：這個鏡頭裡臉的平均位置（素材畫面 0..1）→ 片段打開臉部追蹤（特效的中心跟著臉）。
 * push：推近到臉上（取代一般的推近 / 拉遠；套用端依畫面比例算縮放、位移）。
 */
export interface PlanShot {
  b0: number; b1: number; mediaId: string; in: number; motion?: KenBurns; transition?: PlanTransition; speed?: PlanSpeed; face?: FaceBox; push?: true;
  /** 主角的臉（素材時間，不含指定片段的起點）：片段從這裡開始追主角 */
  anchor?: { t: number; x: number; y: number; w: number; h: number };
  /** 手動對焦，使用裁切後的素材座標與素材時間 */
  focus?: { t: number; x: number; y: number; w: number; h: number };
  /** 鏡頭中間附近實際偵測到的最大的臉（裁切過的片段沒有主角時，從這裡開始追） */
  faceAnchor?: { t: number; x: number; y: number; w?: number; h: number };
}
/** 屬性面板改過的特效方塊（時間、軌道之外的全部：特效、參數、關鍵影格、遮罩、觸發、疊加…） */
export type OverlayFxEdit = Omit<FxItem, 'id' | 'start' | 'duration' | 'trackId' | 'take' | 'group' | 'locked' | 'link'>;

export interface PlanOverlay {
  b0: number; b1: number; moduleId: string; params?: Record<string, number | boolean>; everyBeat?: boolean;
  /** 特效層產生的：觸發方式 */
  trigger?: PlanTrigger;
  /** 特效層產生的：參數的訊號（FxRule.drive） */
  drive?: Record<string, AudioDrive>;
  /** 特效層產生的：第幾層（options.rules 的索引；套用時每層一條特效軌）；沒有 = 舊的點綴 */
  lane?: number;
  /** 屬性面板改過：照這個放 */
  edit?: OverlayFxEdit;
}
/** speedSkip：變速沒套上的影片鏡頭，各原因幾個（產生結果裡顯示，方便調整） */
export type SpeedSkip = 'spacing' | 'kind' | 'short' | 'cut' | 'motion' | 'ban';
export type JointIssue =
  | 'popOff' | 'popSpacing' | 'popTooEarly' | 'popLocked' | 'popPinned' | 'popNoZone'
  | 'popNeedTwoMedia' | 'popNoSubject' | 'popVariantDisabled' | 'popNotCentered' | 'popNoReveal' | 'popNoText'
  | 'speedOff' | 'speedNotVideo' | 'speedTooShort' | 'speedLowEnergy' | 'speedNoBoundary'
  | 'speedHasTransition' | 'speedNeedWhoosh' | 'speedReserved'
  | 'speedSourceShort' | 'speedSourceCut' | 'speedSourceBan' | 'speedLowMotion';
export interface EditPlan { seed: number; seeds: PlanSeeds; recipe: string; shots: PlanShot[]; overlays: PlanOverlay[]; pops: PlanPop[]; speedSkip?: Partial<Record<SpeedSkip, number>>;
  /** 主體跳出的位置（drop + 能量上升）有幾個、能用的主體有幾個（沒有跳出時告訴使用者為什麼） */
  popStats?: { slots: number; subjects: number };
  /** 已連線的段落進場沒有套用成功時的原因（以交界拍號對應） */
  jointIssues?: { b: number; issues: JointIssue[] }[] }
export interface PlanInput {
  beats: { t: number; down: boolean }[];
  music: MusicInfo;
  media: PlanMedia[];
  recipe: Recipe;
  seed: number;
  seeds?: PlanSeeds;
  range?: [number, number];
  options?: PlanOptions;
  board?: { shots?: { b0: number; mediaId: string; in?: number; focus?: { t: number; x: number; y: number; w: number; h: number }; speedShift?: number }[]; cuts?: number[]; fixedRanges?: [number, number][] };
}
export interface PlanSeeds { cuts: number; shots: number; tr: number; fx: number }

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** 規則與拍號各自雜湊，不消耗主亂數。 */
function ruleHash(seed: number, id: string, beat?: number): number {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  if (beat !== undefined) h = Math.imul(h ^ beat, 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function beatTime(beats: { t: number }[], i: number): number {
  if (i < beats.length && i >= 0) {
    const lo = Math.floor(i);
    if (lo === i) return beats[lo].t;
    if (lo + 1 < beats.length) return beats[lo].t + (beats[lo + 1].t - beats[lo].t) * (i - lo);
  }
  return extrapolateBeatTime(beats, i);
}

function createContext(input: PlanInput) {
  const { beats, music, media, recipe, seed } = input;
  const settings = input.options ?? DEFAULT_OPTIONS;
  const start = Math.max(0, Math.min(beats.length, input.range?.[0] ?? 0));
  const end = Math.max(start, Math.min(beats.length, input.range?.[1] ?? beats.length));
  const seeds = input.seeds ?? { cuts: ruleHash(seed, 'cuts'), shots: ruleHash(seed, 'shots'), tr: ruleHash(seed, 'tr'), fx: ruleHash(seed, 'fx') };
  const plan: EditPlan = { seed, seeds: { ...seeds }, recipe: recipe.id, shots: [], overlays: [], pops: [] };
  const hard = new Set<number>([start, end]);
  for (const section of music.sections) {
    if (section.b0 > start && section.b0 < end) hard.add(section.b0);
    if (section.b1 > start && section.b1 < end) hard.add(section.b1);
  }
  for (const drop of music.drops) if (drop > start && drop < end) hard.add(drop);
  const zones = settings.zones ?? [];
  const zoneAt = (b: number) => zones.find((z) => z.b0 <= b && b < z.b1);
  const inZone = (key: 'noPop' | 'noSpeed', b0: number, b1: number) => zones.some((z) => z[key] && b0 < z.b1 && z.b0 < b1);
  const lockedShots = settings.locked?.shots ?? [], lockedFx = settings.locked?.fx ?? [];
  const inLocked = (b0: number, b1: number) => lockedShots.some(([a, b]) => b0 < b && a < b1);
  const hardCuts = [...new Set([...hard, ...zones.flatMap((z) => [z.b0, z.b1]), ...lockedShots.flat(), ...(input.board?.cuts ?? [])]
    .filter((b) => Number.isFinite(b) && b > start && b < end))].sort((a, b) => a - b);
  const pins = (input.board?.shots ?? []).map((shot) => shot.b0).filter((b) => Number.isFinite(b) && b > start && b < end);
  hardCuts.push(...pins.filter((b) => !hardCuts.some((c) => Math.abs(c - b) < 1e-6)));
  hardCuts.sort((a, b) => a - b);
  const duration = (b0: number, b1: number) => beatTime(beats, b1) - beatTime(beats, b0);

  const reveal = new Map<number, PlanPop>();
  const blockedMedia = (id: string, b0: number, b1: number) => plan.pops.some((p) =>
    (p.mediaId === id || p.revealMediaId === id) && b0 < p.b1 && p.b0 < b1);
  const speedOptions = settings.speed;
  const every = !!speedOptions?.every;
  const boost = Math.max(1, speedOptions?.boost ?? 1);
  const reserveReverse = !every && !!speedOptions?.per32 && speedOptions.variants.some((v) =>
    v === 'rewindToCut' || v === 'reverseForwardB' || v === 'rewindReturn');
  const speedRng = reserveReverse ? random(ruleHash(seeds.cuts, 'speed')) : undefined;
  const speedBudget = new Map<number, number>(), speedCounts = new Map<number, number>();
  const fixed = new Map<number, PlanShot>();
  const fixedRamp = new Set<number>();
  const spans: { b0: number; b1: number; fixed?: true }[] = [];
  return { beats, music, media, recipe, seed, seeds, settings, start, end, plan, hard, zones, board: input.board, pins,
    zoneAt, inZone, lockedShots, lockedFx, inLocked, hardCuts, duration, reveal, blockedMedia,
    speedOptions, every, boost, reserveReverse, speedRng, speedBudget, speedCounts, fixed, fixedRamp, spans };
}
type Context = ReturnType<typeof createContext>;

interface AnimSpec {
  beats: number;
  needSubject: boolean;
  needCentered: boolean;
  needOutline: boolean;
  needReveal: boolean;
  needExtraBase: boolean;
  needText: boolean;
  subjectCount: number;
  selfContained: boolean;
  presetMediaId?: string;
}

function animSpec(v: AutoAnimVariant, presets?: Record<string, AnimPresetMeta>): AnimSpec | null {
  if ((POP_VARIANTS as string[]).includes(v)) {
    return {
      beats: v === 'fly' ? 2 : 4,
      needSubject: true,
      needCentered: ['step', 'shake', 'trail', 'grid', 'spin', 'halo'].includes(v),
      needOutline: ['silhouetteWindow', 'subjectHole'].includes(v),
      needReveal: ['crossShot', 'silhouetteWindow', 'subjectHole'].includes(v),
      needExtraBase: v === 'crossShot',
      needText: v === 'textBehind',
      subjectCount: 1,
      selfContained: false,
    };
  }
  if (isCombo(v)) {
    return {
      beats: comboBeats(v),
      needSubject: v !== 'whipSwap',
      needCentered: false,
      needOutline: false,
      needReveal: v === 'whipSwap' || v === 'bodyPortal',
      needExtraBase: false,
      needText: false,
      subjectCount: v === 'tripleSlide' || v === 'relay' || v === 'vFormation' ? 3 : v === 'duoClash' ? 2 : 1,
      selfContained: false,
    };
  }
  const meta = presets?.[v];
  if (!meta) return null;
  return {
    beats: meta.beats,
    needSubject: meta.needSubject,
    needCentered: false,
    needOutline: false,
    needReveal: meta.needReveal,
    needExtraBase: false,
    needText: false,
    subjectCount: meta.subjectCount,
    selfContained: meta.selfContained,
    presetMediaId: meta.mediaId,
  };
}

function moduleSpeedCurve(mod: { id: string; code: string }, b0: number, b1: number, T: (beat: number) => number,
  intensity: number, boost = 1): PlanSpeed | null {
  const D = beatTimeF(T, b1) - beatTimeF(T, b0);
  if (!(D > 0) || !Number.isFinite(D)) return null;
  const k = boost > 1 ? boost : 1;
  const curve = parseCurve(mod.code);
  if (curve) {
    const keys = curveToKeys(curve, D).map((pt) => ({ ...pt, v: pt.v * k }));
    let sourceMin = Infinity, sourceMax = -Infinity;
    for (let i = 0; i <= 64; i++) {
      const v = evalKeys(keys, (D * i) / 64);
      if (!Number.isFinite(v)) return null;
      if (v < sourceMin) sourceMin = v;
      if (v > sourceMax) sourceMax = v;
    }
    return { moduleId: mod.id, knots: [], sourceMin, sourceMax, intensity, ...(k > 1 ? { boost: k } : {}) };
  }
  const fn = getRemapFn({ id: mod.id, kind: 'remap', name: mod.id, code: mod.code });
  if (!fn) return null;
  const params: ParamValues = resolveParams(parseParams(mod.code), {});
  if (mod.id === 'remap-speed' && Number(params.speed ?? 1) === 1) {
    params.speed = +(1 + Math.max(0, Math.min(1, intensity))).toFixed(2);
  }
  const info = { dur: D * k, srcDur: 1e6, in: 0 };
  let sourceMin = Infinity, sourceMax = -Infinity;
  for (let i = 0; i <= 64; i++) {
    const t = (D * k * i) / 64;
    let v: number;
    try {
      v = fn(t, params, info);
    } catch {
      return null;
    }
    if (!Number.isFinite(v)) return null;
    if (v < sourceMin) sourceMin = v;
    if (v > sourceMax) sourceMax = v;
  }
  return { moduleId: mod.id, params, knots: [], sourceMin, sourceMax, intensity, ...(k > 1 ? { boost: k } : {}) };
}

function addJointIssue(plan: EditPlan, b: number, issue: JointIssue) {
  const entry = plan.jointIssues?.find((x) => Math.abs(x.b - b) < 1e-6);
  if (entry) {
    if (!entry.issues.includes(issue)) entry.issues.push(issue);
    return;
  }
  (plan.jointIssues ??= []).push({ b, issues: [issue] });
}

function skeleton(ctx: Context) {
  const { beats, music, media, recipe, seeds, settings, start, end, plan, hardCuts, duration,
    inZone, inLocked, reveal, speedOptions, boost, reserveReverse, speedRng, speedBudget,
    speedCounts, fixed, fixedRamp, spans, lockedShots, zoneAt } = ctx;
  const rng = random(seeds.cuts);
  const crossesPin = (a: number, b: number) => ctx.pins.some((pin) => pin > a && pin < b);
  const popOptions = settings.pops;
  for (const j of ctx.settings.joints ?? []) {
    if (!j.on || !Object.values(j.pop).some((w) => (w ?? 0) > 0)) continue;
    if (!popOptions?.variants.length || !(popOptions.per32 > 0)) addJointIssue(plan, j.b, 'popOff');
    else if (j.b <= start || j.b >= end) addJointIssue(plan, j.b, 'popTooEarly');
  }
  if (popOptions?.variants.length && popOptions.per32 > 0) {
    const popRng = rng;
    const presetIds = Object.keys(popOptions.presets ?? {}) as AutoAnimVariant[];
    const known: AutoAnimVariant[] = [...POP_VARIANTS, ...COMBO_IDS, ...presetIds];
    const enabled = [...new Set(popOptions.variants)].filter((v): v is AutoAnimVariant => known.includes(v));
    const marked = [...new Set(ctx.settings.joints ? ctx.settings.joints.filter((j) => j.on).map((j) => j.b) : popOptions.at ?? [])]
      .filter((b) => b > start && b < end).sort((a, b) => a - b);
    const { drops, rises } = ctx.settings.joints || marked.length ? { drops: marked, rises: [] } : popSlots(music, start, end);
    const budget = new Map<number, number>();
    const counts = new Map<number, number>();
    let lastVariant: AutoAnimVariant | undefined;
    plan.popStats = { slots: drops.length + rises.length, subjects: media.filter((m) => m.kind === 'image' && (m.pop?.ok || m.pop?.loose)).length };
    for (const b1 of [...drops, ...rises]) {
      const joint = ctx.settings.joints?.find((j) => j.on && Math.abs(j.b - b1) < 1e-6);
      const wantPop = !joint || Object.values(joint.pop).some((w) => (w ?? 0) > 0);
      if (joint && !wantPop) continue;
      const jointRng = joint ? random(ruleHash(joint.seed, 'pop', b1)) : popRng;
      const bucket = Math.floor((b1 - start) / 32);
      if (!budget.has(bucket)) budget.set(bucket, Math.floor(popOptions.per32) + (popRng() < popOptions.per32 % 1 ? 1 : 0));
      if (!ctx.settings.joints && !marked.length && (counts.get(bucket) ?? 0) >= budget.get(bucket)!) continue;
      if (plan.pops.some((p) => Math.abs(p.b1 - b1) < 16)) { if (joint) addJointIssue(plan, b1, 'popSpacing'); continue; }
      // 段落進場卡片自己選了種類就照卡片（全域的種類清單只管沒有卡片時的自動挑選）
      const allowed = joint ? known : enabled;
      const requested = joint ? allowed.filter((v) => (joint.pop[v] ?? 0) > 0) : allowed;
      if (joint && !requested.length) { addJointIssue(plan, b1, 'popVariantDisabled'); continue; }
      const specs = requested.map((v) => ({ v, spec: animSpec(v, popOptions.presets) })).filter((x): x is { v: AutoAnimVariant; spec: AnimSpec } => !!x.spec);
      if (!specs.length) { if (joint) addJointIssue(plan, b1, 'popVariantDisabled'); continue; }
      const minBeats = Math.min(...specs.map((x) => x.spec.beats));
      if (inZone('noPop', b1 - minBeats, b1 + 1)) { if (joint) addJointIssue(plan, b1, 'popNoZone'); continue; }
      if (inLocked(b1 - minBeats, b1 + 1)) { if (joint) addJointIssue(plan, b1, 'popLocked'); continue; }
      if (crossesPin(b1 - minBeats, b1)) { if (joint) addJointIssue(plan, b1, 'popPinned'); continue; }
      const sectionKind = music.sections.find((s) => s.b0 <= Math.floor(b1) && Math.floor(b1) < s.b1)?.kind;
      const firstCutoutId = joint?.cutoutMediaIds?.[0] ?? joint?.cutoutMediaId;
      const custom = firstCutoutId ? media.find((m) => m.id === firstCutoutId && (m.pop?.ok || m.pop?.loose)) : undefined;
      const candidates = media.filter((m) => m.kind === 'image' && (m.pop?.ok || m.pop?.loose) &&
        (m.weight !== 0 || !media.some((item) => item.weight !== 0)));
      const subjects = candidates.some((m) => m.popSuit !== 0)
        ? candidates.filter((m) => m.popSuit !== 0) : candidates;
      const hasSelfContained = specs.some((x) => x.spec.selfContained);
      const allNeedSubject = specs.every((x) => x.spec.needSubject);
      // 窗口至少需有另一個底軌素材（除非我的動畫本身已具備完整素材）。
      if (media.length < 2 && !hasSelfContained) { if (joint) addJointIssue(plan, b1, 'popNeedTwoMedia'); continue; }
      if (!subjects.length && !custom && allNeedSubject) { if (joint) addJointIssue(plan, b1, 'popNoSubject'); continue; }
      // 前幾版用過的往後排（越近用過扣越多），每一版換一張
      const recentMedia = popOptions.recentMedia ?? [];
      const staleness = (id: string) => { const i = recentMedia.lastIndexOf(id); return i < 0 ? 0 : 1.5 * (i + 1) / recentMedia.length + 0.5; };
      const fallbackPool = !subjects.length && !custom ? media.filter((m) => !m.popOnly && (m.weight !== 0 || !media.some((item) => item.weight !== 0))) : [];
      const basePool = subjects.length || custom ? subjects : fallbackPool.length ? fallbackPool : media;
      const ranked = basePool.filter((m) => m.id !== custom?.id).map((m) => ({ m, rank: (m.roles === undefined ? 0.5 : sectionKind && m.roles.includes(sectionKind) ? 1 : 0) +
        (m.weight ?? 0.5) * 0.5 + (m.popSuit ?? 0.5) + jointRng() * 0.8 - staleness(m.id) -
        // 已經做過主體跳出的圖往後排，每次換一張
        plan.pops.filter((p) => p.mediaId === m.id).length * 2 })).sort((a, b) => b.rank - a.rank);
      if (custom) ranked.unshift({ m: custom, rank: Infinity });
      const reservedExtras = new Set(joint?.cutoutMediaIds?.slice(1).filter((id): id is string => !!id) ?? []);
      const primaryRanked = firstCutoutId ? ranked : [
        ...ranked.filter((x) => !reservedExtras.has(x.m.id)),
        ...ranked.filter((x) => reservedExtras.has(x.m.id)),
      ];
      let picked: PlanPop | undefined;
      let rejectReason: JointIssue | undefined;
      const validTiming = (beatsLen: number) => b1 - beatsLen >= start && !inZone('noPop', b1 - beatsLen, b1 + 1) &&
        !inLocked(b1 - beatsLen, b1 + 1) && !crossesPin(b1 - beatsLen, b1);
      for (const { m } of primaryRanked) {
        const isSubject = !!(m.pop?.ok || m.pop?.loose);
        // 揭露用的另一個畫面：圖片，或影片（停在片段起點那一格）；不能跟主體是同一支影片
        const revealImages = media.filter((other) => !other.popOnly && other.id !== m.id && other.id !== m.srcId &&
          !plan.pops.some((p) => (p.mediaId === other.id || p.revealMediaId === other.id) &&
            b1 - 4 < p.b1 && p.b0 < b1));
        // 揭露的畫面：偏好不能做主體的圖 > 其他圖 > 影片；同一級裡隨機挑，前幾版用過的先跳過
        const tiers = [revealImages.filter((o) => o.kind === 'image' && o.pop?.ok === false),
          revealImages.filter((o) => o.kind === 'image'), revealImages];
        const tier = tiers.find((t) => t.length) ?? [];
        const freshTier = tier.filter((o) => staleness(o.id) === 0);
        const revealPool = freshTier.length ? freshTier : tier;
        const revealImage = revealPool.length ? revealPool[Math.floor(popRng() * revealPool.length)] : undefined;
        const isCustom = !!firstCutoutId && m.id === firstCutoutId;
        const variants = specs.filter(({ v: _v, spec }) =>
          (!spec.needSubject || isSubject) &&
          (!spec.needCentered || m.pop?.centered || isCustom) &&
          (!spec.needExtraBase || (!!revealImage && media.some((base) =>
            base.id !== m.id && base.id !== revealImage.id &&
            (base.weight !== 0 || !media.some((item) => item.weight !== 0))))) &&
          (!spec.needOutline || (!!m.pop?.path?.trim() && !!revealImage)) &&
          (!spec.needReveal || !!revealImage) &&
          (!spec.needText || !!popOptions.text?.trim()) &&
          (spec.selfContained || media.length >= 2) &&
          validTiming(spec.beats)).map((x) => x.v);
        if (!variants.length) {
          if (joint && !rejectReason && specs.length) {
            const { v, spec } = specs[0];
            if (b1 - spec.beats < start) rejectReason = 'popTooEarly';
            else if (inZone('noPop', b1 - spec.beats, b1 + 1)) rejectReason = 'popNoZone';
            else if (inLocked(b1 - spec.beats, b1 + 1)) rejectReason = 'popLocked';
            else if (crossesPin(b1 - spec.beats, b1)) rejectReason = 'popPinned';
            else if (spec.needSubject && !isSubject) rejectReason = 'popNoSubject';
            else if (!isCustom && spec.needCentered && !m.pop?.centered) rejectReason = 'popNotCentered';
            else if (v === 'textBehind' && !popOptions.text?.trim()) rejectReason = 'popNoText';
            else rejectReason = 'popNoReveal';
          }
          continue;
        }
        // 勾的種類平均輪流：這一版、前幾版都還沒用過的先（最久沒用的優先），不連續兩次一樣
        const used = [...(popOptions.recent ?? []), ...plan.pops.map((p) => p.variant)];
        const age = (v: AutoAnimVariant) => { const i = used.lastIndexOf(v); return i < 0 ? -1 : i; };
        const fresh = variants.filter((v) => v !== lastVariant);
        const cand = fresh.length ? fresh : variants;
        const oldest = Math.min(...cand.map(age));
        const pool = cand.filter((v) => age(v) === oldest);
        const weights = pool.map((v) => joint ? Math.max(0, joint.pop[v] ?? 0) : 1);
        let ticket = jointRng() * weights.reduce((a, b) => a + b, 0);
        const variant = pool[Math.max(0, weights.findIndex((w) => (ticket -= w) < 0))];
        const spec = animSpec(variant, popOptions.presets)!;
        const chosenSubjects: string[] = [];
        for (let i = 0; i < spec.subjectCount; i++) {
          const requestedId = joint?.cutoutMediaIds?.[i] ?? (i === 0 ? joint?.cutoutMediaId : undefined);
          const requested = requestedId && media.find((item) => item.id === requestedId && (item.pop?.ok || item.pop?.loose));
          chosenSubjects.push(requested ? requested.id : i === 0 ? m.id :
            ranked.find((x) => !chosenSubjects.includes(x.m.id) && !reservedExtras.has(x.m.id) && (!spec.needSubject || !!(x.m.pop?.ok || x.m.pop?.loose)))?.m.id ??
            ranked.find((x) => !chosenSubjects.includes(x.m.id) && (!spec.needSubject || !!(x.m.pop?.ok || x.m.pop?.loose)))?.m.id ?? m.id);
        }
        const extraMediaIds = chosenSubjects.slice(1);
        const chosenMediaId = !firstCutoutId && spec.selfContained && spec.presetMediaId && media.some((x) => x.id === spec.presetMediaId)
          ? spec.presetMediaId
          : chosenSubjects[0] ?? m.id;
        picked = { b0: b1 - spec.beats, b1, variant, mediaId: chosenMediaId, cx: m.pop?.cx ?? 0, cy: m.pop?.cy ?? 0,
          ...(spec.needReveal && revealImage ? { revealMediaId: revealImage.id } : {}),
          ...(extraMediaIds.length ? { extraMediaIds } : {}),
          ...(joint ? { subjectOverrides: chosenSubjects.map((_, i) => !!(joint.cutoutMediaIds?.[i] ?? (i === 0 ? joint.cutoutMediaId : undefined))) } : {}),
          // 主體輪廓：遮罩類的形狀；其他種類用它濾掉人以外的東西（只用在原位縮放的層）
          ...(m.pop?.path ? { path: m.pop.path } : {}),
          ...(variant === 'textBehind' ? { text: popOptions.text!.trim() } : {}),
          ...(variant === 'fly' ? { side: jointRng() < 0.5 ? -1 as const : 1 as const } : {}),
          ...((joint?.cutoutEdits?.[0] ?? (isCustom ? joint?.cutoutEdit : undefined)) ?
            { cutoutEdit: (joint?.cutoutEdits?.[0] ?? joint?.cutoutEdit)! } : {}),
          ...(joint?.cutoutEdits ? { cutoutEdits: joint.cutoutEdits } : {}) };
        break;
      }
      if (!picked && hasSelfContained && media.length >= 1) {
        const selfSpecs = specs.filter((x) => x.spec.selfContained && validTiming(x.spec.beats));
        if (selfSpecs.length) {
          const { v, spec } = selfSpecs[0];
          const chosenMediaId = spec.presetMediaId && media.some((x) => x.id === spec.presetMediaId) ? spec.presetMediaId : media[0].id;
          picked = { b0: b1 - spec.beats, b1, variant: v, mediaId: chosenMediaId, cx: 0, cy: 0 };
        }
      }
      if (!picked) { if (joint) addJointIssue(plan, b1, rejectReason ?? 'popNoSubject'); continue; }
      if (crossesPin(picked.b0, picked.b1)) { if (joint) addJointIssue(plan, b1, 'popPinned'); continue; }
      plan.pops.push(picked);
      lastVariant = picked.variant;
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }
    plan.pops.sort((a, b) => a.b1 - b.b1);
  }
  for (const p of plan.pops) reveal.set(p.b1, p);
  if (reserveReverse && speedOptions && speedRng) {
    const enabled = new Set(speedOptions.variants);
    const events = [...new Set([...music.drops, ...music.sections.flatMap((s) => [s.b0, s.b1])])]
      .filter((b) => b > start && b < end);
    const downbeats = Array.from({ length: end - start }, (_, i) => start + i)
      .filter((b) => beats[Math.floor(b)]?.down && music.level[Math.floor(b)] === 2);
    const proposals: { b0: number; b1: number; variant: SpeedVariant; event: number }[] = [];
    for (const b of events) {
      const first = proposals.length;
      const before = music.sections.find((s) => s.b0 <= b - 1 && b - 1 < s.b1);
      const length = before && before.energy < 0.45 ? 4 : 3;
      if (enabled.has('rewindToCut') && b - length >= start &&
        !hardCuts.some((cut) => cut > b - length && cut < b))
        proposals.push({ b0: b - length, b1: b, variant: 'rewindToCut', event: b });
      if (enabled.has('reverseForwardB') && b + 3 <= end && !reveal.has(b) &&
        !hardCuts.some((cut) => cut > b && cut < b + 3))
        proposals.push({ b0: b, b1: b + 3, variant: 'reverseForwardB', event: b });
      if (proposals.length === first + 2 && speedRng() < 0.5)
        [proposals[first], proposals[first + 1]] = [proposals[first + 1], proposals[first]];
    }
    for (const b of downbeats) if (enabled.has('rewindReturn') && b + 4 <= end &&
      Array.from({ length: 4 }, (_, i) => music.level[Math.floor(b + i)]).every((level) => level === 2) &&
      !hardCuts.some((cut) => cut > b && cut < b + 4))
      proposals.push({ b0: b, b1: b + 4, variant: 'rewindReturn', event: b });
    const chosenEvents: number[] = [];
    // 還有開其他（非預留）種類時，倒播預留最多用掉一半的次數，不然全片都是倒播
    const others = speedOptions.variants.some((v) => v !== 'rewindToCut' && v !== 'reverseForwardB' && v !== 'rewindReturn');
    const reserveCounts = new Map<number, number>();
    for (const proposal of proposals) {
      const { b0, b1, variant, event } = proposal;
      if (ctx.board?.shots?.some((pin) => pin.b0 >= b0 && pin.b0 < b1)) continue;
      if (chosenEvents.some((b) => Math.abs(b - event) < 8) ||
        [...fixed.values()].some((shot) => b0 < shot.b1 + 4 && shot.b0 < b1 + 4) ||
        plan.pops.some((pop) => b0 < pop.b1 && pop.b0 < b1 || pop.b1 >= b0 && pop.b1 < b1) || inZone('noSpeed', b0, b1) || inLocked(b0, b1)) continue;
      const bucket = Math.floor((b0 - start) / 32);
      if (!speedBudget.has(bucket)) speedBudget.set(bucket,
        Math.floor(speedOptions.per32) + (speedRng() < speedOptions.per32 % 1 ? 1 : 0));
      if ((speedCounts.get(bucket) ?? 0) >= speedBudget.get(bucket)!) continue;
      if (others && (reserveCounts.get(bucket) ?? 0) >= Math.max(1, Math.ceil(speedBudget.get(bucket)! / 2))) continue;
      const raw = speedCurve(variant, b0, b1, (b) => beatTime(beats, b), speedOptions.intensity);
      if (!raw) continue;
      const curve = boostSpeed(raw, boost);
      const window = curve.sourceMax - curve.sourceMin;
      if (!media.some((m) => m.kind === 'video' &&
        (m.weight !== 0 || !media.some((item) => item.weight !== 0)) &&
        m.duration >= window + 0.02 && (!m.info || m.info.motion.some((v) => v >= 0.15)))) continue;
      fixed.set(b0, { b0, b1, mediaId: '', in: 0, speed: curve });
      if (variant === 'rewindToCut') fixedRamp.add(b0);
      speedCounts.set(bucket, (speedCounts.get(bucket) ?? 0) + 1);
      reserveCounts.set(bucket, (reserveCounts.get(bucket) ?? 0) + 1);
      chosenEvents.push(event);
    }
  }

  for (let b0 = start; b0 < end;) {
    // 鎖住的範圍：上一版的片段留在那裡，跳過去
    const lock = lockedShots.find(([a, b]) => a <= b0 && b0 < b);
    if (lock) { b0 = lock[1]; continue; }
    const fixedShot = fixed.get(b0);
    if (fixedShot) {
      spans.push({ b0, b1: fixedShot.b1, fixed: true });
      b0 = fixedShot.b1;
      continue;
    }
    const nextStop = () => reserveReverse
      ? Math.min(hardCuts.find((b) => b > b0) ?? end,
        [...fixed.keys()].filter((b) => b > b0).sort((a, b) => a - b)[0] ?? end)
      : hardCuts.find((b) => b > b0) ?? end;
    // 平均切開過的範圍：手動切點之間就是一個鏡頭，不再細分
    if (ctx.board?.fixedRanges?.some(([a, b]) => a <= b0 + 1e-6 && b0 < b - 1e-6)) {
      const stop = nextStop();
      spans.push({ b0, b1: stop });
      b0 = stop;
      continue;
    }
    const level = music.level[Math.floor(b0)] ?? 1;
    const zone = zoneAt(b0);
    const cutRng = zone?.seed ? random(ruleHash(zone.seed.cuts, 'cut', Math.round(b0 * 1000))) : rng;
    let length = Math.max(1, zone?.cuts?.mode === 'energy' ? recipe.beatsPerShot[level]
      : zone?.cuts?.mode === 'drum' ? (beats[Math.floor(b0)]?.down ? 1 : 2)
        : zone?.cuts?.beats ?? zone?.beatsPerShot ?? recipe.beatsPerShot[level]);
    if (cutRng() < (zone?.cuts?.jitter ?? recipe.jitter)) length = cutRng() < 0.5 ? Math.max(1, Math.round(length / 2)) : length * 2;
    const stop = nextStop();
    let b1 = Math.min(stop, b0 + length);
    if (length >= 4 && b1 < stop && !beats[Math.floor(b1)]?.down) {
      const aligned = [b1 - 1, b1 + 1, b1 - 2, b1 + 2].find((b) => b > b0 && b < stop && beats[Math.floor(b)]?.down);
      if (aligned !== undefined) b1 = aligned;
    }
    const pinnedStop = ctx.pins.some((pin) => Math.abs(pin - stop) < 1e-6);
    while (b1 < stop && duration(b0, b1) < recipe.minShotSec) b1 = Math.min(stop, b1 + 1);
    while (!pinnedStop && b1 > b0 + 1 && duration(b0, b1) > recipe.maxShotSec) b1--;
    if (!pinnedStop && b1 < stop && duration(b1, stop) < recipe.minShotSec && duration(b0, stop) <= recipe.maxShotSec) b1 = stop;
    if (pinnedStop && b1 < stop && duration(b1, stop) < 1 / 60) b1 = stop;
    spans.push({ b0, b1 });
    b0 = b1;
  }
}

function shots(ctx: Context) {
  const { beats, music, media, recipe, seeds, settings, plan, duration, zoneAt, reveal, blockedMedia,
    fixed, spans } = ctx;
  const rng = random(seeds.shots);
  let queue: PlanMedia[] = [];
  let previousMedia = '';
  const normal = media.filter((item) => !item.popOnly);
  const rotation = normal.some((item) => item.weight !== 0) ? normal.filter((item) => item.weight !== 0) : normal;
  /** 指定片段來自哪支影片（同一支的片段要分開） */
  const srcOf = (m: PlanMedia) => (m as PlanMedia & { srcId?: string }).srcId ?? m.id;
  let previousSrc = '';
  const refill = (order: PlanOptions['order'] = settings.order) => {
    queue = [];
    if (order === 'bag') {
      // 洗牌後重排：每次從「跟上一個不同影片」的裡面，挑剩最多片段的那支影片（同分隨機），同一支影片的片段就會盡量分開
      const groups = new Map<string, PlanMedia[]>();
      for (const m of rotation) groups.set(srcOf(m), [...(groups.get(srcOf(m)) ?? []), m]);
      for (const g of groups.values()) for (let j = g.length - 1; j > 0; j--) {
        const k = Math.floor(rng() * (j + 1));
        [g[j], g[k]] = [g[k], g[j]];
      }
      let lastSrc = previousSrc;
      while (groups.size) {
        const keys = [...groups.keys()];
        const other = keys.filter((k) => k !== lastSrc);
        const pool = other.length ? other : keys;
        const most = Math.max(...pool.map((k) => groups.get(k)!.length));
        const top = pool.filter((k) => groups.get(k)!.length === most);
        const k = top[Math.floor(rng() * top.length)];
        const g = groups.get(k)!;
        queue.push(g.shift()!);
        if (!g.length) groups.delete(k);
        lastSrc = k;
      }
      return;
    }
    const groupSize = order === 'shuffle' ? rotation.length : 3;
    for (let i = 0; i < rotation.length; i += groupSize) {
      const group = rotation.slice(i, i + groupSize);
      for (let j = group.length - 1; j > 0; j--) {
        const k = Math.floor(rng() * (j + 1));
        [group[j], group[k]] = [group[k], group[j]];
      }
      queue.push(...group);
    }
    if (queue.length > 1 && queue[0].id === previousMedia) {
      const i = queue.findIndex((m) => m.id !== previousMedia);
      [queue[0], queue[i]] = [queue[i], queue[0]];
    }
  };
  const usedVideo = new Map<string, { b0: number; b1: number }[]>();
  let previousMotion = 0;
  for (const { b0, b1, fixed: isFixed } of spans) {
    if (isFixed) {
      const shot = fixed.get(b0)!;
      const curve = shot.speed!, window = curve.sourceMax - curve.sourceMin;
      const sectionKind = music.sections.find((s) => s.b0 <= Math.floor(b0) && Math.floor(b0) < s.b1)?.kind;
      const zone = zoneAt(b0);
      const zoneMedia = zone?.mediaIds?.length ? media.filter((m) => zone.mediaIds!.includes(m.id)) : media;
      const pool = zoneMedia.length ? zoneMedia : media;
      const candidates = pool.filter((m) => m.kind === 'video' &&
        (m.weight !== 0 || !pool.some((item) => item.weight !== 0)))
        .map((m) => {
          const latest = m.duration - 0.02 - curve.sourceMax;
          if (!(window > 0) || latest < -curve.sourceMin) return null;
          const prior = (usedVideo.get(m.id) ?? []).map((r) => ({ t0: r.b0, t1: r.b1 }));
          const w0 = m.info ? Math.min(bestIn(m.info, window, 1, prior, rng, m.highlights, m.ban), m.duration - 0.02 - window)
            : rng() * Math.max(0, latest + curve.sourceMin);
          const w1 = w0 + window, margin = (m.info?.step ?? 0.2) / 2;
          const samples = m.info?.motion.slice(Math.max(0, Math.floor(w0 / m.info.step)),
            Math.min(m.info.motion.length, Math.ceil(w1 / m.info.step)));
          const motion = samples?.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : m.info ? 0 : 1;
          if (w0 < -1e-8 || w1 > m.duration - 0.02 + 1e-8 || motion < 0.15 || banned(m.ban, w0, w1) ||
            m.info?.cuts.some((cut) => w0 < cut + margin && w1 > cut - margin)) return null;
          const role = m.roles === undefined ? 0.5 : sectionKind && m.roles.includes(sectionKind) ? 1 : 0;
          return { m, w0, w1, rank: motion + role * 0.1 + (m.weight ?? 0.5) * 0.05 };
        }).filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
        .sort((a, b) => b.rank - a.rank || a.m.id.localeCompare(b.m.id));
      const choice = candidates[0];
      if (choice) {
        const prior = (usedVideo.get(choice.m.id) ?? []).map((r) => ({ t0: r.b0, t1: r.b1 }));
        const w0 = alignPeak(choice.m, choice.w0, window, speedFocus(curve, b0, b1, (b) => beatTime(beats, b)) - curve.sourceMin, prior);
        shot.mediaId = choice.m.id;
        shot.in = w0 - curve.sourceMin;
        usedVideo.set(choice.m.id, [...(usedVideo.get(choice.m.id) ?? []), { b0: choice.w0, b1: choice.w1 }]);
      } else {
        const fallback = pool.find((m) => m.kind === 'video' && m.duration >= duration(b0, b1)) ?? pool[0];
        shot.mediaId = fallback.id;
        delete shot.speed;
      }
      if (!queue.length) refill();
      const index = queue.findIndex((m) => m.id === shot.mediaId);
      if (index >= 0) queue.splice(index, 1);
      plan.shots.push(shot);
      previousMedia = shot.mediaId;
      { const fm = media.find((m) => m.id === shot.mediaId); if (fm) previousSrc = srcOf(fm); }
      continue;
    }
    const level = music.level[Math.floor(b0)] ?? 1;
    const zone = zoneAt(b0);
    const shotOrder = zone?.order ?? settings.order;
    if (!queue.length) refill(shotOrder);
    const shotSec = duration(b0, b1);
    const zoneAllowed = (m: PlanMedia) => !zone?.mediaIds?.length || zone.mediaIds.includes(m.id);
    const sectionKind = music.sections.find((section) => section.b0 <= Math.floor(b0) && Math.floor(b0) < section.b1)?.kind;
    let choice = -1, bestScore = -Infinity;
    const reserved = reveal.get(b0);
    const pinned = ctx.board?.shots?.find((s) => Math.abs(s.b0 - b0) < 1e-6 && media.some((m) => m.id === s.mediaId && !m.popOnly));
    // 輪流隨機：照排好的順序，第一個能用的就用（不看適合度）
    if (shotOrder === 'bag' && !reserved)
      choice = queue.findIndex((m) => zoneAllowed(m) && !blockedMedia(m.id, b0, b1) && m.id !== previousMedia && (m.kind !== 'video' || freeRoom(m.duration, m.ban) + 1e-9 >= shotSec));
    for (let i = 0; i < queue.length && !reserved && shotOrder !== 'bag'; i++) {
      const m = queue[i];
      if (!zoneAllowed(m) || blockedMedia(m.id, b0, b1) || m.id === previousMedia || m.kind === 'video' && freeRoom(m.duration, m.ban) + 1e-9 < shotSec) continue;
      const roleMatch = m.roles === undefined ? 0.5 : sectionKind && m.roles.includes(sectionKind) ? 1 : 0;
      // 有人的素材優先；隨機模式純照隨機挑選
      const shotRng = zone?.seed ? random(ruleHash(zone.seed.shots, m.id, Math.round(b0 * 1000))) : rng;
      const score = shotOrder === 'shuffle' ? shotRng() : roleMatch + (m.weight ?? 0.5) * 0.5 + (m.people ?? 0) * 0.4 + shotRng() * 0.3;
      if (score > bestScore) { bestScore = score; choice = i; }
    }
    if (reserved) choice = queue.findIndex((m) => m.id === (reserved.revealMediaId ?? reserved.mediaId));
    // 備案：先找還有空間（沒被 AI 導演整段避開）的素材，連續同一個也可以
    const room = (m: PlanMedia) => m.kind !== 'video' || freeRoom(m.duration, m.ban) + 1e-9 >= shotSec;
    if (choice < 0 && !reserved) {
      const findDiffRoom = () => queue.findIndex((m) => zoneAllowed(m) && !blockedMedia(m.id, b0, b1) && m.id !== previousMedia && room(m));
      const findDiffAny = () => queue.findIndex((m) => zoneAllowed(m) && !blockedMedia(m.id, b0, b1) && m.id !== previousMedia);
      choice = findDiffRoom();
      if (choice < 0) {
        refill(shotOrder);
        choice = findDiffRoom();
      }
      if (choice < 0) choice = queue.findIndex((m) => zoneAllowed(m) && !blockedMedia(m.id, b0, b1) && room(m));
      if (choice < 0) choice = findDiffAny();
      if (choice < 0) choice = queue.findIndex((m) => zoneAllowed(m) && !blockedMedia(m.id, b0, b1));
      if (choice < 0) choice = queue.findIndex((m) => !blockedMedia(m.id, b0, b1));
    }
    const item = pinned ? media.find((m) => m.id === pinned.mediaId)! : reserved ? media.find((m) => m.id === (reserved.revealMediaId ?? reserved.mediaId))! : queue[choice] ?? media.find(zoneAllowed) ?? queue[0];
    if (pinned) {
      const pinIndex = queue.findIndex((m) => m.id === item.id);
      if (pinIndex >= 0) queue.splice(pinIndex, 1);
    } else if (choice >= 0) queue.splice(choice, 1);
    const shot: PlanShot = { b0, b1, mediaId: item.id, in: 0 };
    if (pinned?.focus) shot.focus = pinned.focus;
    const savedFocuses = item.focuses;
    const useSavedFocus = () => {
      if (shot.focus || !savedFocuses?.length) return;
      shot.focus = savedFocuses.reduce((best, point) =>
        Math.abs(point.t - shot.in) < Math.abs(best.t - shot.in) ? point : best);
    };
    if (item.kind === 'video') {
      if (item.duration + 1e-9 < shotSec) { useSavedFocus(); plan.shots.push(shot); previousMedia = item.id; previousSrc = srcOf(item); continue; }
      const latest = Math.max(0, item.duration - duration(b0, b1));
      const regions = usedVideo.get(item.id) ?? [];
      // 主體跳出揭露的那個鏡頭：去背用的就是素材開頭那一格，要從那一格開始播才接得上（不能另外挑起點）
      if (reserved && !pinned) shot.in = 0;
      else if (item.info) {
        shot.in = bestIn(item.info, duration(b0, b1), level / 2,
          regions.map((r) => ({ t0: r.b0, t1: r.b1 })), rng, item.highlights, item.ban);
      } else {
        const all = [...Array.from({ length: 12 }, () => latest * rng()), 0, latest];
        const free = all.filter((t) => !banned(item.ban, t, t + duration(b0, b1)));
        const options = free.length ? free : all;
        const distance = (candidate: number) => regions.length ? Math.min(...regions.map((r) => Math.max(r.b0 - (candidate + duration(b0, b1)), candidate - r.b1, 0))) : 0;
        shot.in = options.sort((a, b) => distance(b) - distance(a))[0];
      }
      if (pinned?.in !== undefined && Number.isFinite(pinned.in)) shot.in = Math.min(latest, Math.max(0, pinned.in));
      regions.push({ b0: shot.in, b1: shot.in + duration(b0, b1) });
      usedVideo.set(item.id, regions);
    } else if (settings.kenBurns && !reserved) {
      const direction = previousMotion || (rng() < 0.5 ? -1 : 1);
      const current = -direction;
      previousMotion = current;
      const delta = recipe.id === 'calm' ? 0.06 : 0.12;
      // 位移不能超過放大多出來的邊（(scale - 1) / 2），不然會露出黑邊；縮放 1 的那一端置中
      const pan = Math.min(0.04, delta / 2);
      const x = (rng() * 2 - 1) * pan, y = (rng() * 2 - 1) * pan;
      shot.motion = current > 0
        ? { from: { scale: 1, x: 0, y: 0 }, to: { scale: 1 + delta, x, y } }
        : { from: { scale: 1 + delta, x, y }, to: { scale: 1, x: 0, y: 0 } };
    }
    // 分段：這段的轉場清單 / 頻率（null = 不用轉場）
    useSavedFocus();
    plan.shots.push(shot);
    previousMedia = item.id;
    previousSrc = srcOf(item);
  }
}

function transitions(ctx: Context) {
  const { music, recipe, seeds, settings, plan, start, hard, zoneAt, reveal, fixed } = ctx;
  const shared = random(seeds.tr);
  let previousTransition = '';
  for (let i = 0; i < plan.shots.length; i++) {
    const shot = plan.shots[i], b0 = shot.b0;
    if (i && plan.shots[i - 1].b1 !== b0) previousTransition = '';
    if (fixed.has(b0)) { previousTransition = ''; continue; }
    const level = music.level[Math.floor(b0)] ?? 1;
    const zone = zoneAt(b0);
    const reserved = reveal.get(b0);
    // 轉場區塊蓋過分段、分段蓋過風格：區塊裡的轉場照風格的強度挑（風格沒有的當中等強度）
    const peak = level === 2 && !zone?.manual ? settings.peak : undefined;
    const trList = zone?.transitions === undefined ? settings.transitions.map((t) => peak?.trWeights ? { ...t, weight: peak.trWeights[t.id] ?? peak.trWeights['*'] ?? t.weight } : t) : zone.transitions ?? [];
    // 區塊裡的切點各自用自己的亂數：改一塊 / 重抽一塊不會動到別的切點
    const rng = zone?.seed ? random(ruleHash(zone.seed.tr, 'tr', Math.round(b0 * 1000))) : shared;
    if (i && trList.length && !reserved) {
      const special = hard.has(b0) && b0 !== start;
      // 上一個鏡頭剪前倒抽：倒帶衝進硬切或強烈的轉場（柔和的轉場會把倒帶的力道吃掉）
      const rewound = plan.shots[i - 1]?.speed?.variant === 'rewindToCut';
      if (rng() < (zone?.manual ? zone.transitionRate ?? peak?.trRate ?? (special ? recipe.sectionTransitionRate : recipe.transitionRate) : peak?.trRate ?? zone?.transitionRate ?? (special ? recipe.sectionTransitionRate : recipe.transitionRate))) {
        const usable = trList.filter((option) => (option.weight ?? 1) > 0 && (!rewound || STRONG_TR.has(option.id)));
        // 不連續用同一個；只開了一種（例如全部都要 Crash Zoom）就照用
        const fresh = usable.filter((option) => option.id !== previousTransition);
        const options = fresh.length ? fresh : usable;
        if (options.length) {
          const target = music.drops.includes(b0) ? 1 : special ? 0.8 : level / 2;
          const weights = options.map(({ strength, weight }) => Math.exp(-((strength - target) ** 2) / 0.08) * (weight ?? 1));
          let pick = rng() * weights.reduce((sum, weight) => sum + weight, 0);
          let index = weights.findIndex((weight) => (pick -= weight) < 0);
          if (index < 0) index = options.length - 1;
          const moduleId = options[index].id;
          shot.transition = { moduleId, beats: zone?.transitionBeats ?? (special ? Math.min(2, 2 * recipe.transitionBeats) : recipe.transitionBeats) };
          previousTransition = moduleId;
        }
      }
    }
    if (!shot.transition) previousTransition = '';
  }
}

function speed(ctx: Context) {
  const { beats, music, media, seeds, plan, start, end, duration, inZone, reveal,
    speedOptions, every, boost, reserveReverse, speedBudget, speedCounts } = ctx;
  const hasZoneSpeed = ctx.zones.some((z) => z.speedBlock && z.speedBlock.rate > 0 && Object.values(z.speedBlock.w).some((w) => (w ?? 0) > 0));
  const hasJointSpeed = ctx.settings.joints?.some((j) => j.on && Object.values(j.speed).some((w) => (w ?? 0) > 0));
  if (speedOptions?.variants.length && (speedOptions.per32 > 0 || every) || ctx.settings.peak?.speed || hasZoneSpeed || hasJointSpeed) {
    const assignmentRng = random(ruleHash(seeds.shots, 'speed'));
    const skip: Partial<Record<SpeedSkip, number>> = {};
    const skipped = (k: SpeedSkip) => { skip[k] = (skip[k] ?? 0) + 1; };
    plan.speedSkip = skip;
    const regions = new Map<string, { t0: number; t1: number }[]>();
    const regionOf = new Map<PlanShot, { t0: number; t1: number }>();
    const strongTransitions = new Set(['tr-whip', 'tr-zoomblur', 'tr-crashzoom', 'tr-flash', 'tr-rgbsplit', 'tr-glitch']);
    const whooshTransitions = new Set(['tr-whip', 'tr-zoomblur', 'tr-crashzoom', 'tr-push', 'tr-spin']);
    const reverseVariants = new Set<SpeedVariant>(['rewindToCut', 'reverseForwardB', 'rewindReturn', 'beatBoomerang']);
    const remapOf = (id: string) => ctx.settings.remaps?.[id] ?? BUILTIN_MODULES.find((m) => m.id === id && m.kind === 'remap');
    for (const shot of plan.shots) {
      const item = media.find((m) => m.id === shot.mediaId);
      if (item?.kind !== 'video') continue;
      const list = regions.get(item.id) ?? [];
      const region = shot.speed
        ? { t0: shot.in + shot.speed.sourceMin, t1: shot.in + shot.speed.sourceMax }
        : { t0: shot.in, t1: shot.in + duration(shot.b0, shot.b1) };
      list.push(region);
      regionOf.set(shot, region);
      regions.set(item.id, list);
    }
    let lastEnd = -Infinity;
    for (let i = 0; i < plan.shots.length; i++) {
      const shot = plan.shots[i];
      const joint = ctx.settings.joints?.find((j) => j.on && Math.abs(j.b - shot.b1) < 1e-6);
      const jointSpeed = joint ? Object.entries(joint.speed).filter(([, w]) => (w ?? 0) > 0).map(([v]) => v) : [];
      if (shot.speed) {
        const spKey = shot.speed.moduleId ?? shot.speed.variant ?? '';
        if (jointSpeed.length && !jointSpeed.includes(spKey)) addJointIssue(plan, shot.b1, 'speedReserved');
        lastEnd = shot.b1; continue;
      }
      const item = media.find((m) => m.id === shot.mediaId);
      if (inZone('noSpeed', shot.b0, shot.b1)) { if (jointSpeed.length) addJointIssue(plan, shot.b1, 'speedOff'); continue; }
      const zone = ctx.zoneAt(shot.b0);
      const peak = music.level[Math.floor(shot.b0)] === 2 && !zone?.manual ? ctx.settings.peak?.speed : undefined;
      const local = zone?.speedBlock ? { variants: [...new Set([...Object.keys(zone.speedBlock.w).filter((v) => (zone.speedBlock!.w[v] ?? 0) > 0), ...jointSpeed])],
        per32: zone.speedBlock.rate * 32 / Math.max(1, zone.cuts?.beats ?? 2), intensity: zone.speedBlock.intensity }
        : peak ? { variants: [...new Set([...peak.variants, ...jointSpeed])], per32: speedOptions?.per32 ?? 0, intensity: peak.intensity }
          : speedOptions ? { ...speedOptions, variants: [...new Set([...speedOptions.variants, ...jointSpeed])] }
            : jointSpeed.length ? { variants: jointSpeed, per32: 0, intensity: 0.5 } : undefined;
      const everyShot = zone?.speedBlock ? true : peak ? peak.every : every || jointSpeed.length > 0;
      if (!local?.variants.length || (!everyShot && local.per32 <= 0)) { if (jointSpeed.length) addJointIssue(plan, shot.b1, 'speedOff'); continue; }
      const enabled = new Set(local.variants);
      const nextFixed = reserveReverse ? plan.shots.slice(i + 1).find((s) => !!s.speed) : undefined;
      if (item?.kind !== 'video') { if (jointSpeed.length) addJointIssue(plan, shot.b1, 'speedNotVideo'); continue; }
      if (!everyShot && (shot.b0 - lastEnd < 4 || nextFixed && nextFixed.b0 - shot.b1 < 4)) { skipped('spacing'); if (jointSpeed.length) addJointIssue(plan, shot.b1, 'speedOff'); continue; }
      const bucket = Math.floor((shot.b0 - start) / 32);
      if (!speedBudget.has(bucket)) speedBudget.set(bucket,
        Math.floor(local.per32) + (assignmentRng() < local.per32 % 1 ? 1 : 0));
      if (!everyShot && (speedCounts.get(bucket) ?? 0) >= speedBudget.get(bucket)!) { skipped('spacing'); if (jointSpeed.length) addJointIssue(plan, shot.b1, 'speedOff'); continue; }
      const level = music.level[Math.floor(shot.b0)] ?? 1;
      const length = shot.b1 - shot.b0;
      const hits = [...new Set([...music.accents, ...beats.flatMap((beat, b) => beat.down ? [b] : [])])]
        .filter((b) => b > shot.b0 && b < shot.b1);
      const hardEnd = shot.b1 < end && (music.drops.includes(shot.b1) ||
        music.sections.some((section) => section.b0 === shot.b1 || section.b1 === shot.b1)) &&
        !plan.shots[i + 1]?.transition;
      const boundaryEnd = shot.b1 < end && (music.drops.includes(shot.b1) ||
        music.sections.some((section) => section.b0 === shot.b1 || section.b1 === shot.b1));
      const boundaryStart = music.drops.includes(shot.b0) ||
        music.sections.some((section) => section.b0 === shot.b0 || section.b1 === shot.b0);
      const nextStrong = strongTransitions.has(plan.shots[i + 1]?.transition?.moduleId ?? '');
      const nextWhoosh = whooshTransitions.has(plan.shots[i + 1]?.transition?.moduleId ?? '');
      const ownStrong = strongTransitions.has(shot.transition?.moduleId ?? '');
      const candidates: { variant?: SpeedVariant; moduleId?: string; hitBeat?: number }[] = [];
      if (enabled.has('hitRamp') && level >= 1 && length >= 2 && hardEnd) candidates.push({ variant: 'hitRamp' });
      if (enabled.has('beatPulse') && level >= 1 && length >= 2) candidates.push({ variant: 'beatPulse' });
      if (enabled.has('drift') && level === 0 && length >= 4) candidates.push({ variant: 'drift' });
      if (enabled.has('holdHit') && level === 2 && length >= 3 && hits.length)
        candidates.push({ variant: 'holdHit', hitBeat: hits[Math.floor(assignmentRng() * hits.length)] });
      if ((!reserveReverse || peak) && enabled.has('rewindToCut') && (everyShot ? length >= 1 : level >= 1 && length >= 3 &&
        (boundaryEnd && !plan.shots[i + 1]?.transition || nextStrong))) candidates.push({ variant: 'rewindToCut' });
      if (!reserveReverse && enabled.has('reverseForwardB') && level >= 1 && length >= 3 &&
        (boundaryStart || ownStrong) && !reveal.has(shot.b0)) candidates.push({ variant: 'reverseForwardB' });
      if (!reserveReverse && enabled.has('rewindReturn') && level === 2 && length >= 4) candidates.push({ variant: 'rewindReturn' });
      if (enabled.has('beatBoomerang') && level === 2 && length >= 2 && length <= 4) candidates.push({ variant: 'beatBoomerang' });
      if (enabled.has('slowPocket') && level === 1 && length >= 2) candidates.push({ variant: 'slowPocket' });
      // 卡帶停：停住之後接硬切或轉場都可以；1 拍的鏡頭也放得下（減速 3/4 拍 + 停 1/4 拍）
      if (enabled.has('tapeStop') && level >= 1 && length >= 1 && boundaryEnd)
        candidates.push({ variant: 'tapeStop' });
      if (enabled.has('whooshRamp') && level >= 1 && length >= 1 && nextWhoosh)
        candidates.push({ variant: 'whooshRamp' });
      if (enabled.has('beatStutter') && level === 2 && length >= 2)
        candidates.push({ variant: 'beatStutter' });
      for (const id of enabled) {
        if (id === 'remap-none' || id === 'remap-beat' || (['hitRamp', 'beatPulse', 'drift', 'holdHit', 'rewindToCut', 'reverseForwardB', 'rewindReturn', 'beatBoomerang', 'slowPocket', 'tapeStop', 'whooshRamp', 'beatStutter'] as string[]).includes(id)) continue;
        if (length >= 1 && remapOf(id)) candidates.push({ moduleId: id });
      }
      const keyOf = (c: { variant?: SpeedVariant; moduleId?: string }) => (c.moduleId ?? c.variant)!;
      const jointCandidates = jointSpeed.length ? candidates.some((c) => jointSpeed.includes(keyOf(c))) : false;
      if (jointSpeed.length && !jointCandidates) {
        const v = jointSpeed[0];
        if (level < 1) addJointIssue(plan, shot.b1, 'speedLowEnergy');
        else if ((v === 'hitRamp' && length < 2) || length < 1) addJointIssue(plan, shot.b1, 'speedTooShort');
        else if ((v === 'hitRamp' || v === 'tapeStop') && !boundaryEnd) addJointIssue(plan, shot.b1, 'speedNoBoundary');
        else if (v === 'hitRamp' && boundaryEnd && plan.shots[i + 1]?.transition) addJointIssue(plan, shot.b1, 'speedHasTransition');
        else if (v === 'whooshRamp' && !nextWhoosh) addJointIssue(plan, shot.b1, 'speedNeedWhoosh');
      }
      if (!candidates.length) { skipped('kind'); continue; }
      const speedRng = zone?.seed ? random(ruleHash(zone.seed.speed, 'speed', Math.round(shot.b0 * 1000))) : assignmentRng;
      if (zone?.speedBlock && !jointCandidates && speedRng() >= zone.speedBlock.rate) continue;
      const weighted = candidates.map((c) => {
        const k = keyOf(c);
        return Math.max(0, jointCandidates ? joint?.speed[k] ?? 0 : zone?.speedBlock?.w[k] ?? 1);
      });
      const totalWeight = weighted.reduce((a, b) => a + b, 0);
      if (totalWeight <= 0) continue;
      let ticket = speedRng() * totalWeight;
      const pick = candidates[Math.max(0, weighted.findIndex((w) => (ticket -= w) < 0))];
      let speed: PlanSpeed | null = null;
      if (pick.moduleId) {
        const mod = remapOf(pick.moduleId);
        if (mod) {
          speed = moduleSpeedCurve(mod, shot.b0, shot.b1, (b) => beatTime(beats, b), local.intensity, boost);
          if (speed && boost > 1 && speed.sourceMax - speed.sourceMin > item.duration - 0.02) {
            speed = moduleSpeedCurve(mod, shot.b0, shot.b1, (b) => beatTime(beats, b), local.intensity, 1);
          }
        }
      } else if (pick.variant) {
        const raw = speedCurve(pick.variant, shot.b0, shot.b1, (b) => beatTime(beats, b),
          local.intensity, { hitBeat: pick.hitBeat });
        if (raw) {
          speed = boostSpeed(raw, boost);
          if (speed.sourceMax - speed.sourceMin > item.duration - 0.02) speed = raw;
        }
      }
      if (!speed) { skipped('kind'); if (jointCandidates) addJointIssue(plan, shot.b1, 'speedTooShort'); continue; }
      const window = speed.sourceMax - speed.sourceMin;
      const latest = item.duration - 0.02 - speed.sourceMax;
      if (window < 0 || latest < -speed.sourceMin) { skipped('short'); if (jointCandidates) addJointIssue(plan, shot.b1, 'speedSourceShort'); continue; }
      const prior = regions.get(item.id) ?? [];
      const own = prior.indexOf(regionOf.get(shot)!);
      if (own >= 0) prior.splice(own, 1);
      const pick0 = item.info
        ? bestIn(item.info, window, level / 2, prior, assignmentRng, item.highlights, item.ban)
        : assignmentRng() * Math.max(0, latest + speed.sourceMin);
      // 動作最大的那格對準曲線的重點（剪前倒抽 = 開始倒帶那一刻）
      const w0 = alignPeak(item, pick0, window, speedFocus(speed, shot.b0, shot.b1, (b) => beatTime(beats, b)) - speed.sourceMin, prior, everyShot);
      const sourceEnd = w0 + window;
      const isRev = !!pick.variant && reverseVariants.has(pick.variant);
      const margin = isRev ? (item.info?.step ?? 0.2) / 2 : 0.1;
      const meanMotion = item.info ? item.info.motion
        .slice(Math.max(0, Math.floor(w0 / item.info.step)), Math.min(item.info.motion.length, Math.ceil(sourceEnd / item.info.step)))
        .reduce((sum, value, _, samples) => sum + value / samples.length, 0) : 1;
      const why: SpeedSkip | null = !(w0 >= -1e-8 && sourceEnd <= item.duration - 0.02 + 1e-8) ? 'short'
        : banned(item.ban, w0, sourceEnd) ? 'ban'
          : item.info?.cuts.some((cut) => w0 < cut + margin && sourceEnd > cut - margin) ? 'cut'
            : !everyShot && (isRev || pick.variant === 'beatStutter') && meanMotion < 0.15 ? 'motion' : null;
      if (why) {
        skipped(why);
        if (jointCandidates) addJointIssue(plan, shot.b1, why === 'short' ? 'speedSourceShort' : why === 'cut' ? 'speedSourceCut' : why === 'ban' ? 'speedSourceBan' : 'speedLowMotion');
        prior.push(regionOf.get(shot)!);
        continue;
      }
      shot.in = w0 - speed.sourceMin;
      shot.speed = speed;
      prior.push({ t0: w0, t1: sourceEnd });
      speedCounts.set(bucket, (speedCounts.get(bucket) ?? 0) + 1);
      lastEnd = shot.b1;
    }
    for (const j of ctx.settings.joints ?? []) {
      if (j.on && Object.values(j.speed).some((w) => (w ?? 0) > 0) && !plan.shots.some((s) => Math.abs(s.b1 - j.b) < 1e-6))
        addJointIssue(plan, j.b, 'speedTooShort');
    }
  } else {
    for (const j of ctx.settings.joints ?? []) {
      if (j.on && Object.values(j.speed).some((w) => (w ?? 0) > 0)) addJointIssue(plan, j.b, 'speedOff');
    }
  }
  for (const pin of ctx.board?.shots ?? []) {
    if (!Number.isFinite(pin.speedShift) || !pin.speedShift) continue;
    const shot = plan.shots.find((s) => Math.abs(s.b0 - pin.b0) < 1e-6 && s.mediaId === pin.mediaId);
    const item = media.find((m) => m.id === pin.mediaId);
    if (!shot || item?.kind !== 'video') continue;
    const min = -(shot.speed?.sourceMin ?? 0);
    const max = item.duration - 0.02 - (shot.speed?.sourceMax ?? duration(shot.b0, shot.b1));
    shot.in = Math.max(min, Math.min(max, shot.in + pin.speedShift));
  }
}

function fx(ctx: Context) {
  const { beats, music, recipe, seeds, settings, plan, start, end, zones, lockedFx } = ctx;
  const rng = random(seeds.fx);
  const flashes: PlanOverlay[] = settings.dropHit === null ? [] : music.drops.filter((d) => d >= start && d < end)
    .map((d) => ({ b0: d, b1: d + 1, moduleId: settings.dropHit! }));
  const candidates: PlanOverlay[] = [];
  const sectionAt = (beat: number) => music.sections.find((section) => section.b0 <= Math.floor(beat) && Math.floor(beat) < section.b1);
  const levelMatches = (mood: AccentOpt['mood'], beat: number) => {
    const level = music.level[Math.floor(beat)] ?? 0;
    return mood === 'calm' ? level === 0 : mood === 'intense' ? level === 2 : level >= 1;
  };
  const energyMatches = (mood: AccentOpt['mood'], energy: number, intro: boolean, hold: boolean) =>
    !(hold && intro && mood !== 'calm') &&
    (mood === 'calm' ? energy < 0.45 : mood === 'intense' ? energy >= 0.75 : hold || energy >= 0.45);
  const addSpan = (at: number, sectionEnd: number, length: number, option: AccentOpt) => {
    if (at < start || at >= end || at >= sectionEnd) return;
    candidates.push({ b0: at, b1: Math.min(end, sectionEnd, at + Math.max(1, length)), moduleId: option.id,
      ...(option.everyBeat ? { everyBeat: true } : {}) });
  };
  for (const option of settings.accents) {
    if (option.hit) {
      const positions = new Set(music.accents.filter((beat) => beat >= start && beat < end));
      for (let beat = start; beat < end; beat++) if (beat % 8 === 0 && beats[Math.floor(beat)]?.down) positions.add(beat);
      for (const beat of positions) {
        const section = sectionAt(beat);
        if (section && levelMatches(option.mood, beat)) addSpan(beat, section.b1, option.beats ?? 1, option);
      }
      continue;
    }
    for (const section of music.sections) {
      const b0 = Math.max(start, section.b0), b1 = Math.min(end, section.b1);
      if (b0 >= b1 || !energyMatches(option.mood, section.energy, section.kind === 'intro', !option.everyBeat)) continue;
      if (option.everyBeat) {
        for (let beat = b0; beat < b1; beat++) if (beat % 8 === 0 && beats[Math.floor(beat)]?.down)
          addSpan(beat, b1, option.beats ?? (rng() < 0.5 ? 4 : 8), option);
      } else {
        for (const beat of [section.b0, section.b0 + 8])
          addSpan(beat, b1, option.beats ?? (rng() < 0.5 ? 4 : 8), option);
      }
    }
  }
  const selected = [...flashes];
  const order = candidates.map((item) => ({ item, rank: rng() })).sort((a, b) => a.rank - b.rank);
  const accentBudgets = new Map<number, number>();
  for (const { item } of order) {
    if (selected.some((other) => item.b0 < other.b1 + 4 && other.b0 < item.b1 + 4)) continue;
    const window = Math.floor((item.b0 - start) / 32);
    const budget = recipe.accentsPer32;
    if (!accentBudgets.has(window)) accentBudgets.set(window,
      Math.floor(budget) + (rng() < budget % 1 ? 1 : 0));
    const allowed = accentBudgets.get(window)!;
    if (selected.filter((o) => !flashes.includes(o) && Math.floor((o.b0 - start) / 32) === window).length >= allowed) continue;
    selected.push(item);
  }
  selected.sort((a, b) => a.b0 - b.b0 || a.b1 - b.b1);
  plan.overlays = selected.filter((item, i) => (flashes.includes(item) || i === 0 || item.moduleId !== selected[i - 1].moduleId) &&
    !plan.pops.some((p) => item.b0 < p.b1 && p.b0 < item.b1));

  if (settings.rules?.length) {
    const priorities: Record<RuleWhen, number> = { section: 0, beat: 1, cut: 2, accent: 3, drop: 4 };
    const proposals: { overlay: PlanOverlay; rule: RuleOpt; lane: number }[] = [];
    const push = (rule: RuleOpt, lane: number, b0: number, b1: number, trigger?: PlanTrigger) => {
      if (b1 - b0 < 1) return;
      proposals.push({ rule, lane, overlay: { b0, b1, moduleId: rule.moduleId,
        ...(rule.params ? { params: rule.params } : {}), ...(rule.drive ? { drive: rule.drive } : {}), ...(trigger ? { trigger } : {}), lane } });
    };
    const scaled = [...zones].filter((z) => z.fxRate !== undefined && z.fxRate !== 1).sort((a, b) => a.b0 - b.b0);
    const addRule = (rule: RuleOpt, lane: number, b0: number, b1: number, trigger?: PlanTrigger) => {
      b0 = Math.ceil(Math.max(b0, rule.span?.[0] ?? -Infinity));
      b1 = Math.floor(Math.min(b1, rule.span?.[1] ?? Infinity));
      if (b1 - b0 < 1) return;
      // 分段自己的特效層、氛圍類（暗角、顆粒、微弱頻閃…常駐的）不受分段的特效量影響
      if (rule.span || rule.group === 'ambient') return push(rule, lane, b0, b1, trigger);
      // 分段的特效量：分段內外切開，分段裡的機率乘上倍數（觸發型改觸發機率；其他的照倍數抽要不要留）
      let cur = b0;
      for (const z of scaled) {
        if (z.b1 <= cur || z.b0 >= b1) continue;
        if (z.b0 > cur) push(rule, lane, cur, z.b0, trigger);
        const p0 = Math.max(cur, z.b0), p1 = Math.min(b1, z.b1), rate = z.fxRate!;
        cur = p1;
        if (rate <= 0) continue;
        if (trigger) {
          const chance = Math.min(1, (trigger.chance ?? 1) * rate);
          const { chance: _c, ...rest } = trigger;
          push(rule, lane, p0, p1, (chance < 1 ? { ...rest, chance } : rest) as PlanTrigger);
        } else if (rate >= 1 || ruleHash(seeds.fx, `${rule.id}:zone`, p0) / 4294967296 < rate) push(rule, lane, p0, p1);
      }
      if (cur < b1) push(rule, lane, cur, b1, trigger);
    };
    // 變速：衝進剪接點這幾種的落點（下一個鏡頭的第一拍）當重音；變速期間不疊縮放類
    const ramps = ctx.spans.filter(({ b0, b1 }) => {
      if (!ctx.speedOptions || !(ctx.speedOptions.per32 > 0 || ctx.every)) return false;
      if (ctx.inZone('noSpeed', b0, b1)) return false;
      const enabled = ctx.speedOptions?.variants ?? [];
      const length = b1 - b0, level = music.level[Math.floor(b0)] ?? 1;
      const next = plan.shots.find((shot) => shot.b0 === b1);
      const boundary = music.drops.includes(b1) || music.sections.some((s) => s.b0 === b1 || s.b1 === b1);
      return ctx.fixedRamp.has(b0) ||
        enabled.includes('hitRamp') && level >= 1 && length >= 2 && boundary && !next?.transition ||
        enabled.includes('tapeStop') && level >= 1 && boundary ||
        enabled.includes('whooshRamp') && level >= 1 && !!next?.transition &&
          ['tr-whip', 'tr-zoomblur', 'tr-crashzoom', 'tr-push', 'tr-spin'].includes(next.transition.moduleId) ||
        enabled.includes('rewindToCut') && (ctx.every && length >= 1 || level >= 1 && length >= 3 && boundary);
    });
    const landings = ramps.map((shot) => shot.b1).filter((b) => b >= start && b < end);
    const inRamp = (b: number) => ramps.some((shot) => b >= shot.b0 && b < shot.b1);
    for (const [index, rule] of settings.rules.entries()) {
      const lane = rule.lane ?? index;
      if (rule.chance <= 0) continue;
      const ruleSeed = ruleHash(rule.seed ?? seeds.fx, rule.id);
      const draw = (beat: number) => ruleHash(rule.seed ?? seeds.fx, rule.id, beat) / 4294967296;
      if (rule.when === 'beat' || rule.when === 'cut' || rule.when === 'section') {
        for (const section of music.sections) {
          const b0 = Math.max(start, section.b0), b1 = Math.min(end, section.b1);
          const level = section.energy < 0.45 ? 0 : section.energy >= 0.75 ? 2 : 1;
          if (b1 - b0 < 1 || !rule.levels.includes(level)) continue;
          if (rule.when === 'section') {
            if (draw(section.b0) < rule.chance) addRule(rule, lane, b0, b1);
          } else {
            const chance = rule.chance < 1 ? { chance: rule.chance } : {};
            const trigger: PlanTrigger = rule.when === 'beat'
              ? { kind: 'beat', every: rule.every ?? 1, ...chance, seed: ruleSeed }
              : { kind: 'cut', ...chance, seed: ruleSeed };
            addRule(rule, lane, b0, b1, trigger);
          }
        }
      } else if (rule.when === 'accent') {
        const events = new Set(music.accents.filter((b) => b >= start && b < end));
        for (let b = start; b < end; b++) if (b % 8 === 0 && beats[Math.floor(b)]?.down) events.add(b);
        for (const b of landings) events.add(b);
        for (const b of events) {
          const section = sectionAt(b);
          // 變速落點不看能量（變速本身已經挑過）
          if (section && (landings.includes(b) || rule.levels.includes(music.level[Math.floor(b)] as 0 | 1 | 2)) && draw(b) < rule.chance)
            addRule(rule, lane, b, Math.min(end, section.b1, b + (rule.beats ?? 1)));
        }
      } else {
        for (const d of music.drops) if (d >= start && d < end && draw(d) < rule.chance)
          addRule(rule, lane, d, Math.min(end, d + (rule.beats ?? 1)));
      }
    }
    // 改過的特效層：那一層只用使用者排的範圍（照放，自動的再避開）
    proposals.sort((a, b) => priorities[b.rule.when] - priorities[a.rule.when] || a.lane - b.lane || a.overlay.b0 - b.overlay.b0);
    const occupied = new Map<string, Set<number>>();
    const counts = new Map<number, number>();
    const breath = settings.rules.some((rule) => rule.when === 'drop')
      ? new Set(music.drops.filter((d) => d >= start && d < end).map((d) => d - 1)) : new Set<number>();
    for (const { overlay, rule } of proposals) {
      const ambient = rule.group === 'ambient';
      const key = rule.group === 'other' ? `other:${rule.moduleId}` : rule.group;
      const groupBeats = occupied.get(key) ?? new Set<number>();
      let pieceStart = -1;
      const finish = (beat: number) => {
        if (pieceStart < 0) return;
        plan.overlays.push({ ...overlay, b0: pieceStart, b1: beat });
        for (let b = pieceStart; b < beat; b++) {
          if (!ambient) {
            groupBeats.add(b);
            counts.set(b, (counts.get(b) ?? 0) + 1);
          }
        }
        pieceStart = -1;
      };
      for (let b = overlay.b0; b < overlay.b1; b++) {
        const allowed = !lockedFx.some(([x0, x1]) => b >= x0 && b < x1) &&
          (ambient || !groupBeats.has(b) && (counts.get(b) ?? 0) < 4) &&
          (ambient || rule.when === 'drop' || rule.when === 'cut' && rule.group === 'shake' || !breath.has(b)) &&
          // 變速期間不疊一直在動的縮放（每拍 / 整段）；剪接點、重音、drop 這種打一下的照樣打（落點正好是變速衝進去的那一拍）
          (rule.group !== 'zoom' || (rule.when !== 'beat' && rule.when !== 'section') || !inRamp(b)) &&
          (ambient || rule.group === 'flash' || rule.group === 'color' || rule.when === 'cut' && rule.group === 'shake' ||
            !plan.pops.some((p) => b >= p.b0 && b < p.b1 + 1));
        if (allowed) {
          if (pieceStart < 0) pieceStart = b;
        } else finish(b);
      }
      finish(overlay.b1);
      if (!ambient) occupied.set(key, groupBeats);
    }
    plan.overlays.sort((a, b) => a.b0 - b.b0 || (a.lane ?? -1) - (b.lane ?? -1));
  }
  // 有人的鏡頭：打開臉部追蹤；有開推近 / 拉遠就推近到臉上
}

function faces(ctx: Context) {
  const { media, plan, settings, duration } = ctx;
  for (const shot of plan.shots) {
    const m = media.find((x) => x.id === shot.mediaId);
    if (!m) continue;
    const f = m.kind === 'image' ? m.face ?? null
      : m.info ? faceIn(m.info, shot.in + (shot.speed?.sourceMin ?? 0), shot.in + (shot.speed?.sourceMax ?? duration(shot.b0, shot.b1))) : null;
    if (!f || f.h < FACE_MIN_H) continue;
    // 主角在這個鏡頭裡的取樣點（離中間最近的）
    const t0 = m.kind === 'image' ? 0 : shot.in + (shot.speed?.sourceMin ?? 0);
    const t1 = m.kind === 'image' ? 0 : shot.in + (shot.speed?.sourceMax ?? duration(shot.b0, shot.b1));
    const mid = (t0 + t1) / 2;
    // 只用鏡頭用到的那段素材裡的取樣點（放寬一點點）：素材本身有剪接時，範圍外的那格可能是別的畫面，
    // 從那裡開始追會一路追到背景。找不到就不追（推近改成停在臉的位置的關鍵影格）
    const SLACK = 0.25;
    const nearest = (l: typeof m.leadPts) => l?.filter((p) => p.t >= t0 - SLACK && p.t <= t1 + SLACK).sort((a, b) => Math.abs(a.t - mid) - Math.abs(b.t - mid))[0];
    // 認不出主角（側臉、糊掉）：用同框最像主角的那張臉
    const pt = nearest(m.leadPts) ?? nearest(m.leadNear);
    // 有主角、但這個鏡頭附近找不到像他的臉：不追（最大的臉可能是別人）
    if (!pt && m.leadKnown) continue;
    // 推近也對準主角，不是畫面裡最大的臉
    shot.face = pt ? { x: pt.x, y: pt.y, w: pt.w, h: pt.h } : f;
    if (pt) shot.anchor = pt;
    else if (m.kind === 'video' && m.info?.faces) {
      const { step, faces } = m.info;
      let bi = -1;
      for (let i = Math.max(0, Math.ceil((t0 - SLACK) / step)); i <= Math.min(faces.length - 1, Math.floor((t1 + SLACK) / step)); i++)
        if (faces[i] && faces[i]!.h >= FACE_MIN_H && (bi < 0 || Math.abs(i * step - mid) < Math.abs(bi * step - mid))) bi = i;
      if (bi >= 0) shot.faceAnchor = { ...faces[bi]!, t: bi * step };
    }
    if (settings.kenBurns) {
      delete shot.motion;
      shot.push = true;
    }
  }
}

export function planEdit(input: PlanInput): EditPlan {
  const ctx = createContext(input);
  if (!ctx.media.length || ctx.start === ctx.end) return ctx.plan;
  skeleton(ctx);
  shots(ctx);
  transitions(ctx);
  speed(ctx);
  fx(ctx);
  faces(ctx);
  return ctx.plan;
}

const RISE_REACH = 64;

/**
 * 自動找的主體跳出位置（拍號）：drop + 能量往上的段落開頭。
 * 後面的段落還在變大聲（pre-chorus → 副歌）就一路往後走到最大聲的那段，前兆（越來越大聲的鋪陳）不當成副歌
 */
export function popSlots(music: Pick<MusicInfo, 'drops' | 'sections'>, start: number, end: number): { drops: number[]; rises: number[] } {
  const drops = [...new Set(music.drops)].filter((b) => b > start && b < end);
  const secs = music.sections;
  const peakOf = (i: number) => {
    while (i + 1 < secs.length && secs[i + 1].energy > secs[i].energy + 0.02 && secs[i + 1].b0 - secs[i].b0 <= RISE_REACH) i++;
    return i;
  };
  const rises = [...new Set(secs.map((s, i) => (i > 0 && s.energy > secs[i - 1].energy + 0.1 ? peakOf(i) : -1))
    .filter((i) => i > 0 && secs[i].kind !== 'build'))]
    .map((i) => secs[i].b0)
    .filter((b) => b > start && b < end && !drops.includes(b));
  return { drops, rises };
}

/** 臉至少要這麼大（素材高度的比例）才算有人 */
const FACE_MIN_H = 0.03;

/** 計畫的摘要特徵。 */
export function planStats(plan: EditPlan): { shots: number; avgBeatsPerShot: number; transitions: number; overlays: number } {
  const shots = plan.shots.length;
  return {
    shots,
    avgBeatsPerShot: shots ? plan.shots.reduce((sum, s) => sum + s.b1 - s.b0, 0) / shots : 0,
    transitions: plan.shots.filter((s) => s.transition).length,
    overlays: plan.overlays.length,
  };
}

/**
 * 變速鏡頭：在原本挑的位置附近（前後一個鏡頭長），找動作最大的那一格，讓它落在 focus（相對片段開頭的素材秒數）。
 * AI 導演標的精彩秒數加分；放不下（超出素材、跨過剪接點、避開的範圍、跟已經用過的重疊）的位置不考慮；找不到就照原本。
 */
function alignPeak(m: { duration: number; info?: MediaInfo; highlights?: number[]; ban?: Span[] }, w0: number, window: number, focus: number,
  used: { t0: number; t1: number }[], wide = false): number {
  const info = m.info;
  if (!info?.motion.length || !(window > 0)) return w0;
  const end = m.duration - 0.02;
  const half = info.step / 2;
  // wide（每個鏡頭都套用）：整個素材都找，原本的位置放不下也能換到別處
  const lo = wide ? 0 : Math.max(0, w0 - window), hi = wide ? end : Math.min(end, w0 + 2 * window);
  let best = -Infinity, at = w0;
  for (let i = Math.max(1, Math.floor(lo / info.step)); i < info.motion.length && (i - 0.5) * info.step <= hi; i++) {
    // 動作量是這格跟上一格的差：動作發生在兩格中間
    const t = (i - 0.5) * info.step;
    const w = t - focus;
    if (w < 0 || w + window > end || banned(m.ban, w, w + window) ||
      info.cuts.some((c) => w < c + half && w + window > c - half)) continue;
    // 跟已經用過的重疊：扣分（素材不夠時還是可以用）
    const reused = used.some((u) => w < u.t1 && w + window > u.t0) ? 1 : 0;
    const score = info.motion[i] + (m.highlights?.some((h) => Math.abs(h - t) <= info.step) ? 0.3 : 0) - reused;
    if (score > best) { best = score; at = w; }
  }
  return at;
}

/** 強烈的轉場：剪前倒抽可以衝進去（跟變速挑種類時的判斷一樣） */
const STRONG_TR = new Set(['tr-whip', 'tr-zoomblur', 'tr-crashzoom', 'tr-flash', 'tr-rgbsplit', 'tr-glitch']);
