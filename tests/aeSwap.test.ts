import { describe, it } from './logicHarness';
import type { Media } from '../src/store';
import { pickBoardShot } from '../src/engine/aeSwap';

(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const media: Media[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, kind: 'video', url: '', width: 1920, height: 1080, duration: 10, thumb: '', hasAudio: false }));
describe('auto-edit clip swap', () => {
  it('chooses a fresh board shot with a new video start', () => {
    const shots = ['a', 'b', 'c'].map((mediaId, i) => ({ b0: i * 4, b1: i * 4 + 4, mediaId, in: 0 }));
    const picked = pickBoardShot(shots, 1, media, 2, { d: { weight: 1 } }, () => .5);
    if (picked?.mediaId !== 'd' || picked.in !== 4) throw new Error('board pick');
    if (pickBoardShot(shots, 1, media, 2, { d: { weight: 0 } }, () => .5)) throw new Error('zero weight');
  });
});
