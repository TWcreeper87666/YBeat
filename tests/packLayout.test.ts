import { packLayout, type PackItem } from '../src/ui/aeboard/packLayout';

const items: PackItem[] = [
  { id: 'track', kind: 'track', w: 900, h: 310, x: 0, y: 400 },
  { id: 'z1', kind: 'zone', w: 640, h: 410, x: 0, y: 870 },
  { id: 'z2', kind: 'zone', w: 640, h: 280, x: 760, y: 870 },
  { id: 'j1', kind: 'joint', w: 420, h: 460, x: 100, y: 0, group: 'linked' },
  { id: 'j2', kind: 'joint', w: 420, h: 210, x: 100, y: 0, group: 'unlinked' },
  { id: 'f1', kind: 'footage', w: 350, h: 420, x: -380, y: 400 },
  { id: 'p1', kind: 'pool', w: 310, h: 180, x: -380, y: 0 },
  { id: 'l1', kind: 'loose', w: 320, h: 24, x: 0, y: 0, group: 'tr' },
  { id: 'l2', kind: 'loose', w: 320, h: 24, x: 0, y: 0, group: 'tr' },
  { id: 'l3', kind: 'loose', w: 320, h: 24, x: 0, y: 0, group: 'fx' },
];
const placed = packLayout(items);
for (const point of Object.values(placed))
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('non-finite packed position');
for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
  const a = items[i], b = items[j], pa = placed[a.id], pb = placed[b.id];
  if (pa.x < pb.x + b.w && pa.x + a.w > pb.x && pa.y < pb.y + b.h && pa.y + a.h > pb.y)
    throw new Error(`${a.id} overlaps ${b.id}`);
}
if (placed.l1.x !== placed.l2.x || placed.l3.x <= placed.l1.x) throw new Error('loose kinds did not form columns');
const main = items.filter((item) => item.kind !== 'loose');
const scattered = items.filter((item) => item.kind === 'loose');
const mainLeft = Math.min(...main.map((item) => placed[item.id].x));
const mainRight = Math.max(...main.map((item) => placed[item.id].x + item.w));
const mainTop = Math.min(...main.map((item) => placed[item.id].y));
const looseLeft = Math.min(...scattered.map((item) => placed[item.id].x));
const looseRight = Math.max(...scattered.map((item) => placed[item.id].x + item.w));
const looseBottom = Math.max(...scattered.map((item) => placed[item.id].y + item.h));
if (looseBottom >= mainTop || Math.abs((looseLeft + looseRight) - (mainLeft + mainRight)) > 1e-6)
  throw new Error('loose cards are not centered above the other cards');
for (const subset of [[], items.filter((item) => item.kind === 'pool'),
  items.filter((item) => item.kind === 'loose'), items.filter((item) => item.kind !== 'track'),
  [{ id: 'missing', kind: 'joint', w: NaN, h: NaN, x: NaN, y: NaN } as PackItem]]) {
  const points = packLayout(subset);
  for (const item of subset) {
    const point = points[item.id];
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error(`invalid position for ${item.id}`);
  }
}
console.log('PASS packed cards do not overlap, loose cards are centered above, and sparse layouts stay finite');
