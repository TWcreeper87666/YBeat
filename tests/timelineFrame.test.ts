import { rulerSteps } from '../src/engine/rulerTicks';
import { beatSteps, pixelUnit, rowPositions, timelineTicks, unitPixel } from '../src/ui/tl/geometry';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); console.log(`PASS ${message}`); };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-8;

const view: [number, number] = [2.5, 10.5];
for (const unit of [2.5, 3.25, 10.5])
  assert(near(pixelUnit(unitPixel(unit, view, 800), view, 800), unit), `單位與像素往返 ${unit}`);
assert(near(unitPixel(3.5, view, 800), 100), '可視範圍左界是像素零點');

const seconds = timelineTicks([0, 4], 400, 20, 'seconds');
assert(seconds.major === rulerSteps(100).major && seconds.minor === rulerSteps(100).minor,
  '秒尺規沿用主時間軸間隔');
const beats = timelineTicks([2.5, 10.5], 800, 16, 'beats');
assert(beats.major === beatSteps(100).major && beats.minor === beatSteps(100).minor &&
  beats.ticks.every((t) => t.unit >= 2.5 && t.unit <= 10.5), '拍號尺規維持主標籤間距並裁切可視範圍');
assert(beats.ticks.filter((t) => t.major).every((t) => near(t.unit / beats.major, Math.round(t.unit / beats.major))),
  '主刻度是次刻度的整數倍');

const rows = rowPositions([{ height: 30 }, { height: 72 }, { height: 44 }]);
assert(rows[0].top === 0 && rows[1].top === 30 && rows[2].top === 102 && rows[2].height === 44,
  '列的 y 位置只依列定義高度累加');
