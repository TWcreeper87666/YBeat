export type PackKind = 'footage' | 'pool' | 'track' | 'zone' | 'joint' | 'loose';
export type PackItem = { id: string; kind: PackKind; w: number; h: number; x: number; y: number; group?: string };
export type PackedPoint = { x: number; y: number };

/** Place independent card columns around the song, preserving song and zone order. */
export function packLayout(items: PackItem[], gap = 24): Record<string, PackedPoint> {
  const spacing = Number.isFinite(gap) && gap >= 0 ? gap : 24;
  const finite = (value: number) => Number.isFinite(value) ? value : 0;
  items = items.map((item) => ({ ...item, w: Math.max(0, finite(item.w)), h: Math.max(0, finite(item.h)), x: finite(item.x), y: finite(item.y) }));
  const result: Record<string, PackedPoint> = {};
  const of = (kind: PackKind) => items.filter((item) => item.kind === kind);
  const track = of('track')[0];
  const zones = of('zone').sort((a, b) => a.x - b.x);
  const joints = of('joint').sort((a, b) => (a.group === 'unlinked' ? 1 : 0) - (b.group === 'unlinked' ? 1 : 0) || a.x - b.x);
  const footage = of('footage');
  const poolOrder = ['tr', 'speed', 'pop'];
  const pools = of('pool').sort((a, b) => poolOrder.indexOf(a.group ?? '') - poolOrder.indexOf(b.group ?? '') || a.y - b.y);
  const loose = of('loose');
  const placeColumn = (list: PackItem[], x: number, y: number) => {
    for (const item of list) { result[item.id] = { x, y }; y += item.h + spacing; }
  };
  const footageW = Math.max(0, ...footage.map((item) => item.w));
  const poolW = Math.max(0, ...pools.map((item) => item.w));
  const songX = 0;
  const jointBottom = joints.length ? Math.max(...joints.map((item) => item.h)) + spacing : 0;
  const songY = Math.max(400, jointBottom);
  const zoneY = songY + (track?.h ?? 310) + spacing;
  placeColumn(footage, songX - spacing - poolW - spacing - footageW, 0);
  placeColumn(pools, songX - spacing - poolW, 0);
  if (track) result[track.id] = { x: songX, y: songY };
  let zoneX = songX;
  for (const item of zones) { result[item.id] = { x: zoneX, y: zoneY }; zoneX += item.w + spacing; }
  let jointX = songX;
  // 有連線的對齊各自的交界（擠到才往右推），沒連線的接在後面
  for (const item of joints) {
    const x = item.group === 'unlinked' ? jointX : Math.max(jointX, item.x);
    result[item.id] = { x, y: 0 };
    jointX = x + item.w + spacing;
  }
  const kinds = ['tr', 'fx', 'speed', 'pop'];
  const columns = [...kinds.map((kind) => loose.filter((item) => item.group === kind)),
    loose.filter((item) => !kinds.includes(item.group ?? ''))].filter((column) => column.length);
  if (columns.length) {
    const other = items.filter((item) => item.kind !== 'loose');
    const left = other.length ? Math.min(...other.map((item) => result[item.id].x)) : 0;
    const right = other.length ? Math.max(...other.map((item) => result[item.id].x + item.w)) : 0;
    const top = other.length ? Math.min(...other.map((item) => result[item.id].y)) : 0;
    const widths = columns.map((column) => Math.max(...column.map((item) => item.w)));
    const totalWidth = widths.reduce((sum, width) => sum + width, 0) + (columns.length - 1) * spacing;
    const maxHeight = Math.max(...columns.map((column) => column.reduce((sum, item) => sum + item.h, 0) + (column.length - 1) * spacing));
    let x = (left + right - totalWidth) / 2;
    for (let i = 0; i < columns.length; i++) {
      placeColumn(columns[i], x, top - spacing - maxHeight);
      x += widths[i] + spacing;
    }
  }
  return result;
}
