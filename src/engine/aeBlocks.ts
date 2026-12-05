import type { AeJoint, AeJointCard, AeZone, AeZoneBlocks, AutoEditSettings } from './autoEditSettings';
import type { EditPlan, JointIssue, Recipe } from './autoEdit';
import type { AutoAnimVariant } from './subjectPop';
import type { SpeedVariant } from './speedRamp';
import { beatVariantOf } from './beatRemap';
import { $t } from '../i18n';

const randomSeed = () => (Math.random() * 0x100000000) >>> 0;
export const zoneSeeds = (base?: string): AeZoneBlocks['seeds'] => {
  if (base === undefined) return { cuts: randomSeed(), tr: randomSeed(), speed: randomSeed(), fx: randomSeed(), shots: randomSeed() };
  const hash = (key: string) => { let h = 2166136261; for (const c of `${base}:${key}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  return { cuts: hash('cuts'), tr: hash('tr'), speed: hash('speed'), fx: hash('fx'), shots: hash('shots') };
};

/** A style is copied into each zone so editing one block does not alter its neighbors. */
export function zoneTemplate(st: Pick<AutoEditSettings, 'params' | 'rules' | 'trWeights' | 'peak' | 'speedVariants' | 'speedIntensity' | 'speedEvery' | 'speedsPer32' | 'recipe' | 'myStyles'>, level: 0 | 1 | 2 = 1): AeZoneBlocks {
  const saved = st.myStyles.find((s) => `my:${s.id}` === st.recipe);
  const block = level === 2 ? saved?.peakZone ?? saved?.zone : saved?.zone;
  if (block) return { ...structuredClone(block), seeds: zoneSeeds() };
  const p: Recipe = st.params;
  const peak = level === 2 ? st.peak : undefined;
  const tr = peak?.trWeights ?? st.trWeights;
  const variants = peak?.speed?.variants ?? st.speedVariants;
  const rate = peak?.speed?.every ?? st.speedEvery ? 1 : Math.min(1, st.speedsPer32 / Math.max(1, 32 / p.beatsPerShot[level]));
  return {
    cuts: { mode: 'energy', beats: p.beatsPerShot[level], jitter: p.jitter },
    tr: { w: { ...tr }, rate: peak?.trRate ?? (level === 2 ? p.sectionTransitionRate : p.transitionRate), beats: p.transitionBeats },
    speed: { w: Object.fromEntries(variants.map((v) => [v, 1])) as Partial<Record<SpeedVariant, number>>, rate, intensity: peak?.speed?.intensity ?? st.speedIntensity },
    fx: st.rules.filter((r) => r.on && r.levels.includes(level)).map((r) => ({ moduleId: r.moduleId, when: r.when, every: r.every, chance: r.chance })),
    seeds: zoneSeeds(),
  };
}

export function filledZone(zone: AeZone, template: AeZoneBlocks): AeZone & AeZoneBlocks {
  const tr = zone.tr && !Array.isArray(zone.tr) && typeof zone.tr === 'object' ? zone.tr as AeZoneBlocks['tr'] : template.tr;
  return { ...zone, cuts: zone.cuts ?? structuredClone(template.cuts), tr: structuredClone(tr),
    speed: zone.speed ?? structuredClone(template.speed), fx: zone.fx ?? structuredClone(template.fx), seeds: zone.seeds ?? zoneSeeds() };
}

export function defaultJoint(pop: AutoAnimVariant[] = ['step'], rising = false): AeJoint {
  return { on: rising, pop: Object.fromEntries(pop.map((v) => [v, 1])) as AeJoint['pop'], speed: {}, seed: randomSeed() };
}

export type BlockRow = 'cuts' | 'tr' | 'speed' | 'shots' | 'joints' | 'fx' | `fx:${string}`;
export function blockLocked(zone: AeZone, row: BlockRow, columnLocks: readonly string[] = [], rowLocks: readonly string[] = []): boolean {
  return !!zone.locks?.includes('all') || !!zone.locks?.includes(row) || columnLocks.includes('all') || rowLocks.includes(row);
}

export function rerollZone(zone: AeZone, row: Exclude<BlockRow, 'joints'> | 'all', rowLocks: readonly string[] = []): AeZone {
  if (row === 'all') {
    let next = zone;
    for (const key of ['cuts', 'tr', 'speed', 'fx', 'shots'] as const) next = rerollZone(next, key, rowLocks);
    return next;
  }
  if (blockLocked(zone, row, [], rowLocks)) return zone;
  const key = row.startsWith('fx:') ? 'fx' : row;
  return { ...zone, seeds: { ...(zone.seeds ?? zoneSeeds()), [key]: randomSeed() } };
}

export function rerollJointCard(card: AeJointCard, popChoices: readonly string[], speedChoices: readonly string[], rng = Math.random): AeJointCard {
  const currentPop = Object.entries(card.pop).find(([, weight]) => (weight ?? 0) > 0)?.[0];
  const currentSpeed = Object.entries(card.speed).find(([, weight]) => (weight ?? 0) > 0)?.[0];
  const pops = popChoices.filter((id) => id !== currentPop);
  const speeds = speedChoices.filter((id) => id !== currentSpeed);
  const pop = pops[Math.floor(rng() * pops.length)] ?? currentPop ?? popChoices[0];
  const speed = speeds[Math.floor(rng() * speeds.length)] ?? currentSpeed ?? speedChoices[0];
  return { ...card, pop: pop ? { [pop]: 1 } : {}, speed: speed ? { [speed]: 1 } : {}, seed: Math.floor(rng() * 0x100000000) >>> 0 };
}

export function applyTemplate(zone: AeZone, template: AeZoneBlocks, rowLocks: readonly string[] = []): AeZone {
  if (zone.locks?.includes('all')) return zone;
  const next = { ...zone };
  for (const row of ['cuts', 'tr', 'speed', 'fx'] as const) if (!blockLocked(zone, row, [], rowLocks)) {
    if (row === 'fx') {
      const old = zone.fx ?? [];
      next.fx = template.fx.filter((r) => !blockLocked(zone, `fx:${r.moduleId}`, [], rowLocks)).map((r) => ({ ...r }));
      next.fx.push(...old.filter((r) => blockLocked(zone, `fx:${r.moduleId}`, [], rowLocks)));
    } else Object.assign(next, { [row]: structuredClone(template[row]) });
  }
  return next;
}

export function splitZone(list: AeZone[], id: string, at: number, nextId: string): AeZone[] {
  return list.flatMap((zone) => zone.id === id && at > zone.t0 && at < zone.t1
    ? [{ ...zone, t1: at }, { ...zone, id: nextId, t0: at, seeds: zoneSeeds() }] : [zone]);
}

/** Keep both neighboring segments at least one beat long. */
export function zoneBoundaryBeat(raw: number, min: number, max: number, beats: readonly { down?: boolean }[], noSnap = false): number {
  if (min > max) return min;
  const clamped = Math.max(min, Math.min(max, raw));
  if (noSnap) return Math.max(min, Math.min(max, Math.round(clamped * 16) / 16));
  const downbeats = beats.flatMap((beat, i) => beat.down && i >= min && i <= max ? [i] : []);
  if (downbeats.length) return downbeats.reduce((best, beat) => Math.abs(beat - clamped) < Math.abs(best - clamped) ? beat : best);
  return Math.max(min, Math.min(max, Math.round(clamped)));
}

export function moveZoneBoundary(list: AeZone[], nextId: string, at: number): AeZone[] {
  const index = list.findIndex((zone) => zone.id === nextId);
  if (index < 1 || at <= list[index - 1].t0 || at >= list[index].t1) return list;
  return list.map((zone, i) => i === index - 1 ? { ...zone, t1: at } : i === index ? { ...zone, t0: at } : zone);
}

export function mergeZone(list: AeZone[], id: string, targetId?: string): AeZone[] {
  const selected = list.find((zone) => zone.id === id);
  if (!selected) return list;
  const rootId = selected.groupId ?? selected.id;
  const index = list.findIndex((zone) => zone.id === id);
  const target = targetId ? list.find((zone) => zone.id === targetId) : list.slice(index + 1).find((zone) => (zone.groupId ?? zone.id) !== rootId);
  if (!target) return list;
  if ((target.groupId ?? target.id) === rootId) return list.map((zone) => zone.id === target.id || zone.id === rootId
    ? { ...zone, unlinked: undefined } : zone);
  const targetRoot = target.groupId ?? target.id;
  return list.map((zone) => zone.id === targetRoot || zone.groupId === targetRoot ? { ...zone, groupId: rootId, unlinked: undefined }
    : zone.id === rootId ? { ...zone, unlinked: undefined } : zone);
}

export function deleteZone(list: AeZone[], id: string): AeZone[] {
  const index = list.findIndex((zone) => zone.id === id), prior = list[index - 1], removed = list[index];
  if (!prior || !removed) return list;
  const successor = list.find((zone) => zone.groupId === removed.id);
  return list.filter((zone) => zone.id !== id).map((zone) => zone.id === prior.id ? { ...zone, t1: removed.t1 }
    : zone.id === successor?.id ? { ...zone, groupId: undefined }
    : zone.groupId === removed.id ? { ...zone, groupId: successor?.id } : zone);
}

const JOINT_ISSUE_TEXT: Record<JointIssue, string> = {
  popOff: '全域「主體跳出」未開啟或次數為 0',
  popSpacing: '距離上一個跳出動畫不到 16 拍，無法加入',
  popTooEarly: '前方空間不足 4 拍，無法放入跳出動畫',
  popLocked: '交界前 4 拍內有鎖住的片段',
  popPinned: '交界前 4 拍內有固定的鏡頭',
  popNoZone: '此分段已停用跳出動畫',
  popNeedTwoMedia: '素材不足 2 個，無法製作跳出動畫',
  popNoSubject: '沒有可用的去背主體素材（可點遮罩欄位手動指定）',
  popVariantDisabled: '此跳出動畫種類未在全域設定勾選',
  popNotCentered: '主體未置中，無法套用此跳出動畫',
  popNoReveal: '缺少可供揭露的另一個素材或主體輪廓',
  popNoText: '「文字在主體後面」尚未設定文字',
  speedOff: '全域「跟拍變速」未開啟或未啟用',
  speedNotVideo: '交界前的鏡頭不是影片，無法套用進場變速',
  speedTooShort: '交界前的鏡頭太短，無法套用進場變速',
  speedLowEnergy: '交界前段落能量太低，未觸發進場變速',
  speedNoBoundary: '此交界不是音樂段落或 drop 邊界，無法觸發此變速',
  speedHasTransition: '交界有轉場，無法套用「衝入剪接」（需硬切）',
  speedNeedWhoosh: '「甩鏡加速」需要交界處有甩鏡 / 變焦類轉場',
  speedReserved: '交界前鏡頭已被其他倒播變速佔用',
  speedSourceShort: '影片素材剩餘長度不足以套用變速',
  speedSourceCut: '套用變速會跨過影片原本的剪接點',
  speedSourceBan: '可用片段被 AI 導演避開，無法套用變速',
  speedLowMotion: '畫面動作太少，未套用進場變速',
};

/** Evaluate whether a connected joint card took effect and why it failed if not. */
export function jointLinkStatus(opts: {
  card: Pick<AeJointCard, 'pop' | 'speed' | 'zoneId'>;
  beat: number;
  zoneSkipped?: boolean;
  plan?: Pick<EditPlan, 'pops' | 'shots' | 'jointIssues'> | null;
  popOn: boolean;
  popsPer32: number;
  popVariants: readonly AutoAnimVariant[];
  speedOn: boolean;
}): { status: 'ok' | 'warn' | 'error'; reason: string | null } {
  const { card, beat, zoneSkipped, plan, popOn, popsPer32, popVariants, speedOn } = opts;
  const wantPop = Object.values(card.pop).some((w) => (w ?? 0) > 0);
  const wantSpeed = Object.values(card.speed).some((w) => (w ?? 0) > 0);
  if (!wantPop && !wantSpeed) return { status: 'error', reason: $t('尚未選擇跳出動畫或進場變速') };
  if (zoneSkipped) return { status: 'error', reason: $t('分段太短或未連線，無法產生進場切點') };
  if (!plan) return { status: 'ok', reason: null };
  const popOk = !wantPop || (popOn && popsPer32 > 0 && popVariants.length > 0 && plan.pops.some((p) => Math.abs(p.b1 - beat) < 1e-3));
  const speedOk = !wantSpeed || (speedOn && plan.shots.some((s) => Math.abs(s.b1 - beat) < 1e-3 && !!s.speed &&
    ((s.speed.variant && (card.speed[s.speed.variant] ?? 0) > 0) ||
     (s.speed.moduleId && ((card.speed[s.speed.moduleId] ?? 0) > 0 ||
       (beatVariantOf(s.speed.moduleId) && (card.speed[beatVariantOf(s.speed.moduleId)!] ?? 0) > 0))))));
  if (popOk && speedOk) return { status: 'ok', reason: null };
  const issues = plan.jointIssues?.find((x) => Math.abs(x.b - beat) < 1e-3)?.issues ?? [];
  const reasons: string[] = [];
  if (wantPop && !popOk) {
    if (!popOn || popsPer32 <= 0 || !popVariants.length) reasons.push($t(JOINT_ISSUE_TEXT.popOff));
    else {
      const popIssues = issues.filter((k) => k.startsWith('pop'));
      if (popIssues.length) popIssues.forEach((k) => reasons.push($t(JOINT_ISSUE_TEXT[k])));
      else reasons.push($t('無法在此交界加入跳出動畫'));
    }
  }
  if (wantSpeed && !speedOk) {
    if (!speedOn) reasons.push($t(JOINT_ISSUE_TEXT.speedOff));
    else {
      const speedIssues = issues.filter((k) => k.startsWith('speed'));
      if (speedIssues.length) speedIssues.forEach((k) => reasons.push($t(JOINT_ISSUE_TEXT[k])));
      else reasons.push($t('無法在此交界套用進場變速'));
    }
  }
  const anyOk = (wantPop && popOk) || (wantSpeed && speedOk);
  return { status: anyOk ? 'warn' : 'error', reason: reasons.join('；') };
}

type BoardCuts = { cuts?: number[]; fixedRanges?: [number, number][] };
const cutGrid = (b: number) => Math.round(b * 16) / 16;

/** 把 b0..b1 平均切成 parts 段：範圍內原本的手動切點換成等分點，範圍記成固定（編排器不再自動細分） */
export function evenCuts(board: BoardCuts, b0: number, b1: number, parts: number, n: number): Required<BoardCuts> {
  const a = Math.max(0, Math.min(b0, b1)), b = Math.min(n, Math.max(b0, b1));
  const count = Math.max(1, Math.round(parts));
  const points = Array.from({ length: count + 1 }, (_, k) => cutGrid(a + (b - a) * k / count)).filter((x) => x > 0 && x < n);
  const kept = (board.cuts ?? []).filter((x) => x <= a - .08 || x >= b + .08);
  const cuts = [...kept, ...points.filter((x) => !kept.some((y) => Math.abs(x - y) <= .08))].sort((x, y) => x - y);
  let range: [number, number] = [a, b];
  const others: [number, number][] = [];
  for (const r of board.fixedRanges ?? []) {
    if (r[0] <= range[1] && range[0] <= r[1]) range = [Math.min(range[0], r[0]), Math.max(range[1], r[1])];
    else others.push(r);
  }
  return { cuts, fixedRanges: [...others, range].sort((x, y) => x[0] - y[0]) };
}

/** 播放頭所在的固定範圍改回自動：拿掉範圍和其中的切點（兩端保留） */
export function clearFixedRange(board: BoardCuts, beat: number): Required<BoardCuts> {
  const range = board.fixedRanges?.find(([a, b]) => a <= beat && beat < b);
  if (!range) return { cuts: board.cuts ?? [], fixedRanges: board.fixedRanges ?? [] };
  return { cuts: (board.cuts ?? []).filter((x) => x <= range[0] + .08 || x >= range[1] - .08),
    fixedRanges: (board.fixedRanges ?? []).filter((r) => r !== range) };
}
