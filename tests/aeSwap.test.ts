import { describe, it } from './logicHarness';
import { makeClip, useStore, type Media } from '../src/store';
import { useAutoEdit } from '../src/engine/autoEditSettings';
import { pickBoardShot, swapClips } from '../src/engine/aeSwap';
import { resetHistory, settleHistory, undo } from '../src/engine/history';

(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const media: Media[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, kind: 'video', url: '', width: 1920, height: 1080, duration: 10, thumb: '', hasAudio: false }));
const setup = () => {
  useAutoEdit.setState({ pick: 'all', direction: null });
  const clips = [
    makeClip({ mediaId: 'a', start: 0, duration: 2, track: 0 }),
    makeClip({ mediaId: 'b', start: 2, duration: 2, track: 0 }),
    makeClip({ mediaId: 'c', start: 4, duration: 2, track: 0 }),
  ];
  useStore.setState({ media, clips, audios: [], effects: [], tracks: { video: [{}], fx: [{}], audio: [{}] }, selected: [] });
  resetHistory();
  return clips;
};

describe('auto-edit clip swap', () => {
  it('chooses a fresh board shot with a new video start', () => {
    const shots = ['a', 'b', 'c'].map((mediaId, i) => ({ b0: i * 4, b1: i * 4 + 4, mediaId, in: 0 }));
    const picked = pickBoardShot(shots, 1, media, 2, { d: { weight: 1 } }, () => .5);
    if (picked?.mediaId !== 'd' || picked.in !== 4) throw new Error('board pick');
    if (pickBoardShot(shots, 1, media, 2, { d: { weight: 0 } }, () => .5)) throw new Error('zero weight');
  });
  it('keeps placement, changes footage, and avoids adjacent footage', () => {
    const clips = setup();
    const old = clips[1];
    if (swapClips([old.id]) !== 1) throw new Error('swap count');
    const now = useStore.getState().clips[1];
    if (now.start !== old.start || now.duration !== old.duration || now.track !== old.track || now.mediaId !== 'd') throw new Error('clip replacement');
    settleHistory();
    undo();
    if (useStore.getState().clips[1].mediaId !== 'b') throw new Error('single undo step');
  });

  it('skips locked clips and locked tracks', () => {
    const clips = setup();
    useStore.setState({ clips: clips.map((c, i) => i === 1 ? { ...c, locked: true as const } : c) });
    if (swapClips([clips[1].id]) !== 0) throw new Error('locked clip changed');
    useStore.setState({ clips, tracks: { video: [{ locked: true }], fx: [{}], audio: [{}] } });
    if (swapClips([clips[1].id]) !== 0) throw new Error('locked track changed');
  });

  it('swaps each selected eligible clip in one change', () => {
    const clips = setup();
    if (swapClips([clips[0].id, clips[2].id]) !== 2) throw new Error('multi-swap count');
    const now = useStore.getState().clips;
    if (now[0].mediaId === 'a' || now[2].mediaId === 'c' || now[1].mediaId !== 'b') throw new Error('multi-swap result');
    settleHistory();
    undo();
    if (useStore.getState().clips.some((c, i) => c.mediaId !== clips[i].mediaId)) throw new Error('multi-swap undo');
  });
});
