import { useSession } from '../src/sessionStore';
// store 用了 localStorage（persist）：測試裡給一個空的
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
const warn = console.warn;
console.warn = () => {};
import { useStore } from '../src/store';
import { resetHistory, undo } from '../src/engine/history';

let fails = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) fails++;
};
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

const media = [{ id: 'm1', name: 'v', kind: 'video', url: '', width: 1080, height: 1920, duration: 10, hasAudio: true }];
const clip = { id: 'c1', mediaId: 'm1', track: 0, start: 0, duration: 4, in: 0, fit: 'cover', transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }, keys: {}, remap: { moduleId: 'remap-speed', params: {} }, transitionIn: null, transitionOut: null, volume: 1, link: 'L1' };
const au = { id: 'a1', mediaId: 'm1', track: 0, start: 0, duration: 4, in: 0, volume: 1, fadeIn: 0, fadeOut: 0, rate: 1, link: 'L1' };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(useStore.setState({ media: media as any, clips: [clip as any], audios: [au as any], effects: [] }), useSession.setState({ selected: ['clip:c1', 'audio:a1'], selection: { type: 'clip', id: 'c1' } }));

ok(useStore.getState().splitAtTimes([3, 1, 2, 9]) === 6, '影片 + 原音各切 3 刀（範圍外的時間不算）');
const s = useStore.getState();
const check = (list: { start: number; duration: number; in: number }[], name: string) => {
  const l = [...list].sort((a, b) => a.start - b.start);
  ok(l.length === 4, `${name}：切成 4 段`);
  ok(l.every((x, i) => near(x.start, i) && near(x.duration, 1) && near(x.in, i)), `${name}：每段 1 秒、不重疊、素材位置接得上`);
};
check(s.clips, '影片');
check(s.audios, '原音');
const pairs = s.clips.every((c) => s.audios.some((a) => a.link === c.link && near(a.start, c.start)));
ok(pairs && new Set(s.clips.map((c) => c.link)).size === 4, '每段影片跟同時間的原音連在一起，各段的連結不同');
ok(useSession.getState().selected.length === 8, '切完全部選取');

{
  const video = { id: 'video', name: 'video', kind: 'video' as const, url: 'blob:video', width: 10, height: 10, duration: 10, hasAudio: true };
  useStore.setState({ media: [video], clips: [], audios: [], effects: [], tracks: { video: [{ id: 'v0' }], fx: [], audio: [] } });
  useStore.getState().addClip(video.id, 0);
  const id = useStore.getState().clips[0].id;
  resetHistory();
  ok(useStore.getState().removeClipAudio(id), 'remove clip sound');
  ok(!useStore.getState().clips[0].audio && useStore.getState().audios.length === 0, 'clip sound removed');
  undo();
  ok(useStore.getState().clips[0].audio?.volume === 1, 'undo restores clip sound');
  useStore.setState({ tracks: { video: [{ id: 'v0', locked: true }], fx: [], audio: [] } });
  ok(!useStore.getState().removeClipAudio(id), 'locked track keeps clip sound');
}
console.warn = warn;
console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
if (fails) process.exit(1);
