import { setTrackFixture, trackNumber } from './trackFixtures';
// store 用了 localStorage（persist）：測試裡給一個空的
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};
import { makeClip, useStore, type Media } from '../src/store';
import { beginHistoryTransaction, endHistoryTransaction, redo, resetHistory, settleHistory, undo } from '../src/engine/history';
import { aeFootage, useAutoEdit } from '../src/engine/autoEditSettings';
import { applyProposals } from '../src/ai/projectTools';
import { overlayTrack, zoneBeat, zoneTime, autoZones, canReplaceLast, facePush, planItems, songZones, takeSig, type MusicSource } from '../src/engine/autoEditApply';
import { RECIPES } from '../src/engine/autoEdit';
import type { MusicInfo } from '../src/engine/musicAnalysis';
import { mediaToFrame } from '../src/engine/follow';
import { fxLevel } from '../src/engine/tracks';
import type { EditPlan } from '../src/engine/autoEdit';
import { speedCurve } from '../src/engine/speedRamp';
import { clipSource } from '../src/engine/remap';
import { makeCtx } from '../src/engine/renderer';
import { buildTake } from '../src/engine/takes';

let fails = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) fails++;
};
const S = () => useStore.getState();

const media: Media[] = [
  { id: 'v', name: 'v.mp4', kind: 'video', url: '', width: 1080, height: 1920, duration: 3, hasAudio: true },
  { id: 'i', name: 'i.jpg', kind: 'image', url: '', width: 1080, height: 1920, duration: 0, hasAudio: false },
];
const reset = (clips = 0) => {
  setTrackFixture({
    media, clips: clips ? [makeClip({ mediaId: 'v', start: 0, duration: 1 })] : [], audios: [], effects: [],
    tracks: { video: [{}], fx: [{}], audio: [{}] }, selection: null, selected: [],
  });
  resetHistory();
};

// 每拍 0.5 秒，16 拍；第 0 拍 = 片段開頭、第 16 拍 = 片段結尾
const src = { beats: Array.from({ length: 16 }, (_, i) => ({ t: i * 0.5, s: 1, down: i % 4 === 0 })), time: (i: number) => Math.min(8, Math.max(0, i) * 0.5) } as unknown as MusicSource;
const plan: EditPlan = {
  seed: 1, recipe: 'rhythm',
  shots: [
    { b0: 0, b1: 4, mediaId: 'i', in: 0, motion: { from: { scale: 1, x: 0, y: 0 }, to: { scale: 1.12, x: 0.02, y: 0 } } },
    { b0: 4, b1: 8, mediaId: 'v', in: 2, transition: { moduleId: 'tr-whip', beats: 0.5 } },
    { b0: 8, b1: 16, mediaId: 'i', in: 0, transition: { moduleId: 'tr-crossfade', beats: 1 } },
  ],
  overlays: [
    { b0: 8, b1: 9, moduleId: 'fx-flash' },
    { b0: 10, b1: 14, moduleId: 'fx-zoompulse', everyBeat: true },
    { b0: 14, b1: 15, moduleId: 'fx-nope' },
  ],
};

reset();
const { clips, effects } = planItems(plan, src, S());
ok(clips.length === 3 && clips[0].start === 0 && clips[2].start + clips[2].duration === 8, '鏡頭換成秒數，接滿整段');
ok(clips[1].in === 1 && (!clips[1].audio || clips[1].audio.volume === 0), '影片 in 不超出素材長度（3 秒素材、2 秒鏡頭 → in 1）、原音靜音');
ok(!!clips[0].keys.scaleX && clips[0].keys.scaleX![1].v === 1.12 && clips[0].keys.scaleX![1].t === 2, '圖片有推近的關鍵影格');
ok(!clips[0].transitionIn && clips[1].transitionIn?.moduleId === 'tr-whip' && Math.abs(clips[1].transitionIn.duration - 0.25) < 1e-9, '轉場長度 = 拍數 × 拍長');
ok(effects.length === 2, '不存在的模組略過');
ok(effects[1].trigger?.kind === 'beat' && effects[1].duration === 2, '每拍觸發的點綴');
ok(effects[0].duration <= 0.5, '衝擊特效只打一下（不超過一拍）');

// 空的時間軸：直接用唯一的影片軌，特效放在影片軌上方
applyProposals([{ summary: '', op: { op: 'add_items', clips, effects } }]);
ok(S().tracks.video.length === 1 && S().clips.length === 3 && S().clips.every((c) => trackNumber('video', c.trackId) === 0), '空時間軸 → 用原本的影片軌');
const ft = S().effects[0].trackId;
ok(S().effects.every((e) => e.trackId === ft) && fxLevel(S().tracks, trackNumber('fx', ft)) >= S().tracks.video.length, '點綴在影片軌上方的特效軌');
undo();
ok(S().clips.length === 0 && S().effects.length === 0, '一步復原');

// 已經有片段：新增一條最上層的影片軌
reset(1);
applyProposals([{ summary: '', op: { op: 'add_items', clips, effects } }]);
ok(S().tracks.video.length === 2 && S().clips.filter((c) => trackNumber('video', c.trackId) === 1).length === 3 && S().clips.filter((c) => trackNumber('video', c.trackId) === 0).length === 1, '有內容 → 新增最上層影片軌，不動原本的片段');
ok(S().effects.every((e) => fxLevel(S().tracks, trackNumber('fx', e.trackId)) >= 2), '特效軌在新影片軌上方');

// 主體跳出：計畫 → 片段
reset();
const popPlan: EditPlan = {
  seed: 1, recipe: 'rhythm',
  shots: [
    { b0: 0, b1: 8, mediaId: 'v', in: 0 },
    { b0: 8, b1: 16, mediaId: 'i', in: 0, transition: { moduleId: 'tr-whip', beats: 0.5 }, motion: { from: { scale: 1.12, x: 0.03, y: -0.02 }, to: { scale: 1, x: 0, y: 0 } } },
  ],
  overlays: [],
  pops: [{ b0: 4, b1: 8, variant: 'shake', mediaId: 'i', cx: 0.2, cy: -0.1 }],
};
const pp = planItems(popPlan, src, S());
// 主體跳出 = 一個動畫（不再是一堆片段）
const anim = pp.anims[0];
const subjLayer = anim?.layers.find((l) => anim.slots.find((x) => x.id === l.slotId)?.role === 'subject')!;
const revealClip = pp.clips.find((c) => c.trackId === pp.clips[0].trackId && c.start === 4)!;
ok(pp.anims.length === 1 && pp.clips.every((c) => c.trackId === pp.clips[0].trackId), '主體跳出變成一個動畫，鏡頭只在底下那層');
ok(anim.start === 2 && anim.start + anim.duration === 4 && anim.trackId !== pp.clips[0].trackId && anim.presetId === 'shake', '動畫：在揭露拍前 4 拍、剛好結束在揭露拍、上面一層');
ok(anim.slots.find((x) => x.role === 'subject')!.mediaId === 'i' && anim.slots.find((x) => x.role === 'subject')!.cutout?.mode === 'auto', '主體：那張圖、去背');
ok(subjLayer.keys.scaleX!.map((k) => k.v).join() === '0.55,0.7,0.85,1,1' && subjLayer.keys.scaleX![0].ease === 'hold', '每拍放大一級（停住型關鍵影格），最後 = 1');
ok(Math.abs(subjLayer.keys.x![0].v - 0.09) < 1e-9 && subjLayer.keys.x!.at(-1)!.v === 0, '縮放時位移補償，主體留在原位；最後位移 0 跟完整圖對齊');
ok(subjLayer.effects?.length === 2 && subjLayer.effects.every((f) => f.beatEvery), '震閃：兩個每拍觸發的特效');
ok(!!anim.group && revealClip.group === anim.group && pp.clips.filter((c) => c.group === anim.group).length === 2, '動畫、底下的鏡頭、揭露的鏡頭同一組（一起鎖住）');
ok(!revealClip.transitionIn && revealClip.keys.scaleX![0].v === 1 && revealClip.keys.x![0].v === 0, '揭露拍：硬切、完整圖從原尺寸開始（拉遠改成推近）');

// 主體跳出（影片的一格）：主體層停在那一格、揭露拍從那一格接著播
{
  reset();
  const v = S().media.find((m) => m.id === 'v')!;
  const frame = { ...v, id: 'v@3.00', srcId: 'v', from: 3, duration: v.duration - 3 };
  const plan: EditPlan = {
    seed: 1, recipe: 'rhythm',
    shots: [{ b0: 0, b1: 8, mediaId: 'v', in: 0 }, { b0: 8, b1: 12, mediaId: 'v@3.00', in: 0 }],
    overlays: [], pops: [{ b0: 4, b1: 8, variant: 'step', mediaId: 'v@3.00', cx: 0, cy: 0 }],
  };
  const r = planItems(plan, src, S(), [v, frame]);
  const sub = r.anims[0]?.slots.find((x) => x.role === 'subject');
  const rev = r.clips.find((c) => c.trackId === r.clips[0].trackId && c.start === 4)!;
  ok(!!sub && sub.mediaId === 'v' && sub.sourceTime === 3 && sub.cutout?.mode === 'auto', '動畫的主體：原影片的那一格（3 秒）、去背');
  ok(!!rev && rev.mediaId === 'v' && rev.in === 3 && rev.remap?.moduleId !== 'remap-curve', '揭露拍：同一支影片從那一格接著播（正常速度）');
}

// 特效層指定的參數訊號：隨機的換一個種子；跟音量的只聽音樂那一軌；沒指定的（暗角）不跟著動
{
  reset();
  const plan: EditPlan = { seed: 1, recipe: 'rhythm', shots: [{ b0: 0, b1: 8, mediaId: 'v', in: 0 }], overlays: [
    { b0: 0, b1: 8, moduleId: 'fx-flash', lane: 0, trigger: { kind: 'beat', every: 1, seed: 1 }, drive: { intensity: { source: 'random', min: 0, max: 0.9, rate: 2 } } },
    { b0: 0, b1: 8, moduleId: 'fx-zoompulse', lane: 1, drive: { amount: { source: 'level', min: 0, max: 0.2 } } },
    { b0: 0, b1: 8, moduleId: 'fx-vignette', lane: 2 },
  ], pops: [] };
  const fx = planItems(plan, src, S()).effects;
  // 隱藏（眼睛關掉）的那層：照樣在編排裡，只是不放進這一版
  const hidden = planItems(plan, src, S(), [], { lanes: new Set([1]) }).effects;
  ok(!hidden.some((e) => e.moduleId === 'fx-zoompulse') && hidden.some((e) => e.moduleId === 'fx-flash'), '隱藏的特效層不放進這一版');
  const fl = fx.find((e) => e.moduleId === 'fx-flash')?.audio?.intensity;
  ok(!!fl && fl.source === 'random' && fl.max === 0.9 && typeof fl.seed === 'number', '閃白強度隨機');
  const lv = fx.find((e) => e.moduleId === 'fx-zoompulse')?.audio?.amount;
  ok(!!lv && lv.source === 'level' && (src.audio ? JSON.stringify(lv.from) === JSON.stringify({ audio: [src.audio.trackId] }) : !lv.from), '跟音量的只聽音樂');
  ok(!fx.find((e) => e.moduleId === 'fx-vignette')?.audio, '暗角不跟著動');
  // 不合併：每一層各自一個特效、各自一條軌（屬性面板才對得到編排的方塊）
  ok(fx.length === 3 && fx.every((e) => !e.stack) && new Set(fx.map((e) => e.trackId)).size === 3, '同範圍的特效層不合併、各一條軌');
  ok(overlayTrack(plan, 2, { lanes: new Set([1]) }) === 1 && hidden.find((e) => e.moduleId === 'fx-vignette')?.trackId !== hidden[0].trackId, '隱藏一層：後面的軌道往前補、對應算法一樣');
  // 屬性面板改過的方塊：照改過的內容放，時間照方塊
  const edited = planItems({ ...plan, overlays: plan.overlays.map((o) => o.lane === 2 ? { ...o, b0: 2, edit: { moduleId: 'fx-grain', params: { amount: 0.3 }, keys: { amount: [] } } } : o) }, src, S()).effects;
  const g = edited.find((e) => e.moduleId === 'fx-grain');
  ok(!!g && g.params.amount === 0.3 && g.start === 1 && g.duration === 3 && new Set(edited.map((e) => e.trackId)).size === 3 && !edited.some((e) => e.moduleId === 'fx-vignette'), '改過的特效方塊照改過的內容放');
}

// 跟拍變速：計畫 → 變速曲線片段
reset();
const T2 = (i: number) => Math.min(8, Math.max(0, i) * 0.5);
const pulse = speedCurve('beatPulse', 0, 4, T2, 0.5)!;
const hold = speedCurve('holdHit', 4, 8, T2, 1, { hitBeat: 5 })!;
const spPlan: EditPlan = {
  seed: 1, recipe: 'rhythm', overlays: [], pops: [],
  shots: [
    { b0: 0, b1: 4, mediaId: 'v', in: 0.5, speed: pulse },
    { b0: 4, b1: 8, mediaId: 'v', in: 0.2, speed: hold },
    { b0: 8, b1: 12, mediaId: 'v', in: 2.5, speed: speedCurve('beatPulse', 8, 12, T2, 0.5)! },
  ],
};
const sc = planItems(spPlan, src, S()).clips;
const mods = makeCtx(S()).modules;
const srcAt = (c: typeof sc[number], t: number) => clipSource(c, t, media[0], mods).src;
ok(sc[0].remap.moduleId === 'remap-beat' && sc[0].in === 0.5 && Math.abs(srcAt(sc[0], 2) - (0.5 + pulse.sourceMax)) < 1e-3, '每拍快慢：變速曲線、in 照計畫、結尾用掉的素材 = 曲線長度');
const mid = srcAt(sc[0], 0.25), quarter = srcAt(sc[0], 0.05) - srcAt(sc[0], 0);
ok(mid > 0.5 && quarter / 0.05 > (srcAt(sc[0], 0.3) - srcAt(sc[0], 0.2)) / 0.1, '拍點附近比拍與拍之間快');
const h0 = srcAt(sc[1], 0.5 + 0.01), h1 = srcAt(sc[1], 0.5 + 0.2);
ok(Math.abs(h0 - h1) < 1e-6 && srcAt(sc[1], 1.5) > h1, '重音定格：停住後再接著播');
ok(sc[2].remap.moduleId === 'remap-none', '素材不夠長（3 秒素材從 2.5 秒開始）→ 改回常速');

// 多層：track = 第幾層 → 每層一條新的影片軌，疊在最上面
reset(1);
const base = makeClip({ mediaId: 'i', start: 0, duration: 2, track: 0 });
const top1 = makeClip({ mediaId: 'i', start: 0, duration: 1, track: 1, aiMatte: true });
const top2 = makeClip({ mediaId: 'i', start: 0, duration: 1, track: 2 });
applyProposals([{ summary: '', op: { op: 'add_items', clips: [base, top1, top2], effects: [] } }]);
const tr = (id: string) => trackNumber('video', S().clips.find((c) => c.id === id)?.trackId ?? '');
ok(S().tracks.video.length === 4 && tr(base.id) === 1 && tr(top1.id) === 2 && tr(top2.id) === 3, `三層 → 三條新軌（原本的在最下面）：${[tr(base.id), tr(top1.id), tr(top2.id)]}`);
reset();
applyProposals([{ summary: '', op: { op: 'add_items', clips: [base, top1], effects: [] } }]);
ok(S().tracks.video.length === 2 && tr(base.id) === 0 && tr(top1.id) === 1, '空時間軸：基本層用原本的軌，上面加一條');
{
  reset();
  const txt = makeClip({ mediaId: '', start: 0, duration: 1, track: 1, text: { text: 'BEAT' } as any });
  applyProposals([{ summary: '', op: { op: 'add_items', clips: [makeClip({ mediaId: 'i', start: 0, duration: 1 }), txt], effects: [] } }]);
  ok(S().clips.some((c) => c.text?.text === 'BEAT' && trackNumber('video', c.trackId) === 1), '文字片段（沒有素材）也會放上去');
}

// 面板設定也能復原（能量曲線、數字），而且跟時間軸在同一條紀錄裡
reset();
useAutoEdit.getState().reset();
resetHistory();
const pts = [{ x: 0, y: 0 }, { x: 0.5, y: 0.7 }, { x: 1, y: 0 }];
useAutoEdit.getState().set({ shape: { gain: 0, contrast: 1, points: pts } });
settleHistory();
useAutoEdit.getState().set({ recipe: 'hype' });
settleHistory();
undo();
ok(useAutoEdit.getState().recipe === 'rhythm' && useAutoEdit.getState().shape.points.length === 3, '復原一步 = 只退回最後的設定變更');
undo();
ok(useAutoEdit.getState().shape.points.length === 2, '再復原 = 曲線的點拿掉');
redo();
ok(useAutoEdit.getState().shape.points[1]?.y === 0.7, '重做把點放回來');
useAutoEdit.getState().set({ analysis: null });
settleHistory();
undo();
ok(useAutoEdit.getState().shape.points.length === 2, '分析結果不算一步（復原的是曲線）');

// 巢狀交易 = 一步
reset();
beginHistoryTransaction();
beginHistoryTransaction();
applyProposals([{ summary: '', op: { op: 'add_items', clips, effects: [] } }]);
endHistoryTransaction(true);
useAutoEdit.getState().set({ kenBurns: false });
endHistoryTransaction(true);
ok(S().clips.length === 3, '巢狀交易裡的變更有套上');
undo();
ok(S().clips.length === 0 && useAutoEdit.getState().kenBurns, '巢狀交易一步復原（含面板設定）');

// 指定片段：虛擬素材（長度 = 片段長度），放上時間軸換回原素材、入點加上片段起點
{
  reset();
  const long: Media = { ...media[0], id: 'L', duration: 60 };
  setTrackFixture({ media: [...media, long] });
  const st = { ...useAutoEdit.getState(), pick: 'list' as const, segs: [{ id: 's1', mediaId: 'L', a: 10, b: 13 }, { id: 's2', mediaId: 'L', a: 40, b: 50 }, { id: 's3', mediaId: 'i', a: 0, b: 0 }, { id: 's4', mediaId: 'gone', a: 0, b: 1 }] };
  const feet = aeFootage(S(), st);
  ok(feet.length === 3 && feet[0].id === 'L@s1' && feet[0].duration === 3 && feet[0].from === 10 && feet[0].srcId === 'L' && feet[2].id === 'i', '片段 → 虛擬素材；圖片用原素材；不存在的素材略過');
  ok(aeFootage(S(), { ...st, pick: 'all', segs: [] }).length === 3, '全部素材 → 素材庫全部');
  ok(aeFootage(S(), { ...st, segs: [] }).length === 0, '自選清單清空 → 沒有素材');
  const segPlan: EditPlan = { seed: 1, recipe: 'rhythm', overlays: [], shots: [
    { b0: 0, b1: 4, mediaId: 'L@s1', in: 2 },
    { b0: 4, b1: 8, mediaId: 'L@s2', in: 1 },
  ] };
  const r = planItems(segPlan, src, S(), feet);
  ok(r.clips[0].mediaId === 'L' && r.clips[0].in === 11, '入點 = 片段起點 + 片段內的入點（不超出片段：3 秒片段、2 秒鏡頭 → 1）');
  ok(r.clips[1].mediaId === 'L' && r.clips[1].in === 41, '同一支影片的另一段');
}

// 推近到臉：臉往畫面中間移、放大、不露黑邊
{
  const m = { width: 1920, height: 1080 };
  const aspect = 16 / 9;
  const clip = makeClip({ mediaId: 'x', start: 0, duration: 2 });
  clip.keys = facePush({ x: 0.5, y: 0.4, h: 0.15 }, m, aspect, 2);
  const [fx, fy] = mediaToFrame(clip, m, 2, aspect, 0.5, 0.4);
  ok(Math.abs(fx - 0.5) < 1e-6 && Math.abs(fy - 0.5) < 1e-6, `臉到畫面中間（${fx.toFixed(3)}, ${fy.toFixed(3)}）`);
  const k = clip.keys!.scaleX!;
  ok(k[0].v < k[1].v && k[1].v <= 1.45 && k[1].v >= 1.12, '從寬推近，縮放 1.12..1.45');
  clip.keys = facePush({ x: 0.02, y: 0.02, h: 0.1 }, m, aspect, 2);
  const s1 = clip.keys!.scaleX![1].v;
  const [l, t] = mediaToFrame(clip, m, 2, aspect, 0, 0);
  ok(l <= 1e-6 && t <= 1e-6 && s1 > 1, '臉在角落：不露黑邊');
}

// 推近到臉（有追蹤目標）：跟隨鏡頭（片段位置跟著目標）+ 縮放從寬推近，不再用跟隨推近特效
{
  reset();
  const face = { x: 0.5, y: 0.4, h: 0.15 };
  const plan: EditPlan = { seed: 1, recipe: 'rhythm', overlays: [], pops: [], shots: [
    { b0: 0, b1: 8, mediaId: 'v', in: 0, face, push: true },
    { b0: 8, b1: 16, mediaId: 'i', in: 0, face, push: true, anchor: { t: 0, x: 0.5, y: 0.4, w: 0.1, h: 0.15 } },
  ] };
  const [a, b] = planItems(plan, src, S()).clips;
  const z0 = a.transform.scaleX, z1 = z0 * (a.followCam?.push ?? 1);
  ok(!!a.subject && !!a.followCam?.edge && !Object.keys(a.keys ?? {}).length && !a.effects?.some((f) => f.moduleId === 'fx-followpush'), '影片：有追蹤目標、跟隨鏡頭、沒有寫死的關鍵影格');
  ok(z0 > 1 && z1 > z0 && z1 >= 1.12 - 1e-3 && z1 <= 1.45 + 1e-3, `縮放 + 推近參數：從寬推近（${z0} → ${z1}）`);
  ok(!!b.subject && !!b.followCam?.push && !Object.keys(b.keys ?? {}).length, '圖片也一樣');
}

// 再一版：正在編輯的那一版還在就可以（每一版自己存，時間軸上改不到它的內容）
{
  reset();
  const focus = { t: .5, x: .2, y: .4, w: .1, h: .2 };
  const focused: EditPlan = { seed: 1, recipe: 'rhythm', overlays: [], pops: [], shots: [
    { b0: 0, b1: 4, mediaId: 'v@seg', in: 0, focus,
      anchor: { t: 0, x: .8, y: .8, w: .1, h: .1 } },
  ] };
  const footage = { ...media[0], id: 'v@seg', srcId: 'v', from: 1, duration: 2,
    crop: { x: .25, y: .1, w: .5, h: .8 } };
  const clip = planItems(focused, src, S(), [footage]).clips[0];
  const anchor = clip.subject?.kind === 'box' ? clip.subject.anchors[0] : undefined;
  ok(!!anchor && anchor.t === 1.5 && Math.abs(anchor.box[0] - .35) < 1e-9 &&
    Math.abs(anchor.box[1] - .42) < 1e-9, '手動對焦優先於主角，裁切座標與素材時間換回原素材');
  ok(!!clip.followCam?.edge && clip.followCam.push === undefined, '沒有臉的對焦跟隨鏡頭但不推近');
}

// 再一版：正在編輯的那一版還在就可以（每一版自己存，時間軸上改不到它的內容）
{
  reset();
  useAutoEdit.setState({ takes: [buildTake('t1', 'v1', { clips: [makeClip({ mediaId: 'i', start: 0, duration: 1 })], effects: [], audios: [], anims: [] }, 0)] });
  useAutoEdit.getState().set({ lastTake: { id: 't1', sig: '' } });
  ok(canReplaceLast(), '正在編輯的那一版還在 → 可以再一版');
  useAutoEdit.setState({ takes: [] });
  ok(!canReplaceLast(), '那一版不見了 → 不能');
  useAutoEdit.getState().set({ lastTake: null });
}

// 新的一批放在時間軸最後面：用那段時間空著的軌道，不會一直加新軌；音樂放空著的音訊軌
{
  reset(1);
  const end = Math.max(...S().clips.map((c) => c.start + c.duration));
  const late = [makeClip({ mediaId: 'i', start: end, duration: 1, track: 0 }), makeClip({ mediaId: 'i', start: end, duration: 1, track: 1 })];
  const n0 = S().tracks.video.length;
  applyProposals([{ summary: '', op: { op: 'add_items', clips: late, effects: [], audios: [{ id: 'au', mediaId: 'i', track: 0, start: end, duration: 1, in: 0, volume: 1, fadeIn: 0, fadeOut: 0, rate: 1 }] } }]);
  const tr = (id: string) => trackNumber('video', S().clips.find((c) => c.id === id)?.trackId ?? '');
  ok(tr(late[0].id) === 0 && tr(late[1].id) === 1 && S().tracks.video.length === Math.max(n0, 2), `接在後面：基本層用第一條軌（${tr(late[0].id)}, ${tr(late[1].id)}）`);
  ok(S().audios.some((a) => a.id === 'au'), '音樂也放上去');
}

// 自動分段：每個歌曲段落都有自己的區塊設定；歌有自己的分段就不自動分
{
  const zb = Array.from({ length: 96 }, (_, i) => ({ t: i * 0.5 }));
  const zm = { energy: zb.map(() => 0.5), level: zb.map(() => 1), drops: [64], accents: [],
    sections: [{ b0: 0, b1: 32, energy: 0.3, kind: 'intro' }, { b0: 32, b1: 64, energy: 0.5, kind: 'build' }, { b0: 64, b1: 96, energy: 0.9, kind: 'drop' }] } as MusicInfo;
  const az = autoZones(zb, 48, zm, RECIPES.rhythm);
  ok(az.length === 3 && az[0].t0 === 0 && az[0].t1 === 16 && az[1].t0 === 16 && az[1].t1 === 32 && az[2].t0 === 32 && az[2].t1 === 48, '自動分段覆蓋每個歌曲段落');
  ok(az[0].cuts?.beats === RECIPES.rhythm.beatsPerShot[0] && az[1].cuts?.beats === RECIPES.rhythm.beatsPerShot[1], '開場與鋪陳各用自己的鏡頭模板');
  ok(az[2].cuts?.beats === RECIPES.rhythm.beatsPerShot[2] && az[2].tr && !Array.isArray(az[2].tr) && az[2].tr.rate === RECIPES.rhythm.sectionTransitionRate, '高潮套用高能量模板');
  const song = { mediaId: 'x', a: 0, b: 48 };
  ok(songZones(song, zb, zm, RECIPES.rhythm).auto && !songZones({ ...song, zones: [] }, zb, zm, RECIPES.rhythm).auto && songZones({ ...song, zones: [] }, zb, zm, RECIPES.rhythm).list.length === 0, '自己的分段（空的也算）不自動分');
}

if (fails) {
  console.log(`\n${fails} 個失敗`);
  process.exit(1);
}

// 分段的秒數 ↔ 拍號：來回換不會跑（小數拍也一樣），整拍讀回來是整數
{
  const beats = [0.06, 0.5, 0.94, 1.4, 1.86].map((t) => ({ t }));
  for (const b of [0, 1, 2.5, 3.25, 4.5, 5]) {
    const t = Math.round(zoneTime(b, beats, 2.3) * 1000) / 1000;
    ok(Math.abs(zoneBeat(t, beats, 2.3) - b) < 0.01, `分段秒數 ↔ 拍號來回不跑：${b} → ${t} → ${zoneBeat(t, beats, 2.3)}`);
  }
  ok(zoneBeat(zoneTime(2, beats, 2.3), beats) === 2, '分段整拍讀回來是整數');
}

// 屬性面板改過的動畫（PlanPop.edit）：重排照改過的內容放，時間 / 位置照方塊；拖長度照樣用改過的
{
  const base = planItems(popPlan, src, S()).anims[0];
  const { id: _i, start: _s, duration: _d, trackId: _t, group: _g, take: _k, beatTimes: _b, ...edit } = base;
  edit.name = '改過';
  edit.slots = edit.slots.map((x) => x.role === 'subject' ? { ...x, cutout: { mode: 'auto' as const, edit: { mediaId: 'i', fix: [] } } } : x);
  const again = planItems({ ...popPlan, pops: [{ ...popPlan.pops[0], edit }] }, src, S()).anims[0];
  ok(again.name === '改過' && again.slots.find((x) => x.role === 'subject')!.cutout?.edit?.mediaId === 'i', '改過的動畫：重排照改過的內容（含去背修正）');
  ok(again.start === 2 && again.duration === 2 && again.id !== base.id && again.beatTimes?.length === 5, '改過的動畫：時間照方塊、新的 id、每拍時間');
  const longer = planItems({ ...popPlan, pops: [{ ...popPlan.pops[0], b0: 2, edit }] }, src, S()).anims[0];
  ok(longer.name === '改過' && longer.start === 1 && longer.duration === 3 && longer.beatTimes?.length === 7, '改過的動畫拖長：照樣用改過的、時間跟著變');
}
