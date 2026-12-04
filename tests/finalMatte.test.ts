import { strict as assert } from 'node:assert';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;

// Minimal canvas raster for testing the real CutoutFix pipeline in Node.
class TestImageData {
  data: Uint8ClampedArray;
  constructor(public width: number, public height: number) { this.data = new Uint8ClampedArray(width * height * 4); }
}
class TestCanvas {
  width: number; height: number; pixels: Uint8ClampedArray;
  constructor(w: number, h: number) { this.width = w; this.height = h; this.pixels = new Uint8ClampedArray(w * h * 4); }
  getContext() {
    const c = this;
    let points: [number, number][] = [];
    let sx = 1, sy = 1;
    return {
      imageSmoothingEnabled: false, fillStyle: '#fff', strokeStyle: '#fff', lineCap: '', lineJoin: '', lineWidth: 1,
      putImageData(img: TestImageData) { c.pixels.set(img.data); },
      drawImage(src: TestCanvas, _x: number, _y: number, w: number, h: number) {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const si = ((Math.floor(y * src.height / h) * src.width) + Math.floor(x * src.width / w)) * 4;
          const di = (y * c.width + x) * 4;
          c.pixels.set(src.pixels.subarray(si, si + 4), di);
        }
      },
      setTransform(x: number, _b: number, _c: number, y: number) { sx = x; sy = y; },
      beginPath() { points = []; }, moveTo(x: number, y: number) { points.push([x * sx, y * sy]); },
      lineTo(x: number, y: number) { points.push([x * sx, y * sy]); }, closePath() {},
      fill() {
        const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
        const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(c.width, Math.ceil(Math.max(...xs)));
        const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(c.height, Math.ceil(Math.max(...ys)));
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) c.pixels[(y * c.width + x) * 4] = this.fillStyle === '#fff' ? 255 : 0;
      },
      stroke() {}, getImageData() { return { data: c.pixels }; },
    };
  }
}
(globalThis as any).ImageData = TestImageData;
(globalThis as any).OffscreenCanvas = TestCanvas;

import { seedMatte, MATTE_SIZE } from '../src/engine/matte';
import { finalMatteBox } from '../src/engine/finalMatte';
import { subjectCenter } from '../src/engine/animPlace';
import type { Media } from '../src/store';

const media = { id: 'final-matte-test', url: 'test.png', kind: 'image', width: 100, height: 100 } as Media;
const data = new Uint8Array(MATTE_SIZE * MATTE_SIZE);
for (let y = 128; y < 192; y++) for (let x = 128; x < 192; x++) data[y * MATTE_SIZE + x] = 255;
seedMatte(media.id, data);
const before = finalMatteBox(media, 0)!;
const centerBefore = subjectCenter(media, 0, { w: 100, h: 100 })!;
const edit = { mediaId: media.id, fix: [{ op: 'add' as const, pts: [[0.75, 0.3], [0.95, 0.3], [0.95, 0.7], [0.75, 0.7]] as [number, number][] }] };
const after = finalMatteBox(media, 0, edit)!;
const centerAfter = subjectCenter(media, 0, { w: 100, h: 100 }, edit)!;
assert.ok(after[2] > before[2] + 0.2, 'final box includes added mask region');
assert.ok(centerAfter.cx > centerBefore.cx + 0.05, 'placement center follows the final edited matte');
assert.deepEqual(finalMatteBox(media, 0, edit), after, 'edited box is cached consistently');
edit.fix = [{ op: 'erase', pts: [[0.35, 0.35], [0.65, 0.35], [0.65, 0.65], [0.35, 0.65]] }];
assert.notDeepEqual(finalMatteBox(media, 0, edit), after, 'changing the fix invalidates final bounds');
console.log('PASS final matte bounds and placement center');
