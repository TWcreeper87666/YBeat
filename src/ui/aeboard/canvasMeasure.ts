import { CANVAS_SIZE_LIMITS, type CanvasSizeKind } from './canvasShared';

/** Measure the usable minimum at the node's current width, after container queries settle. */
export function measureCanvasMinimum(node: HTMLElement, kind: CanvasSizeKind): { w: number; h: number } {
  const limit = CANVAS_SIZE_LIMITS[kind];
  const header = node.querySelector<HTMLElement>(':scope > header');
  const headerMin = header ? Array.from(header.children).reduce((sum, child) =>
    sum + (child.classList.contains('spacer') ? 0 : child.tagName === 'STRONG' ? 60 : (child as HTMLElement).offsetWidth), 24) : 0;
  const w = Math.min(limit.maxW, Math.max(limit.minW, headerMin));
  const fields = node.querySelector<HTMLElement>(':scope > .aeb-card-fields');
  if (fields) {
    const items = Array.from(fields.children).filter((el): el is HTMLElement => el instanceof HTMLElement);
    const columns = getComputedStyle(fields).gridTemplateColumns.split(' ').length;
    const heights = items.map((field) => {
      const slot = field.querySelector<HTMLElement>(':scope > .aeb-block-slot');
      const content = field.scrollHeight - (slot?.offsetHeight ?? 0);
      return Math.max(35, content + (slot ? Math.min(slot.scrollHeight, 86) : 0));
    });
    const rowCount = Math.ceil(heights.length / columns);
    let body = 0;
    if (kind === 'joint' && columns === 2 && heights.length === 3) body = Math.max(heights[0] + heights[1] + 6, heights[2]);
    else {
      for (let row = 0; row < rowCount; row++) body += Math.max(...heights.slice(row * columns, (row + 1) * columns));
      body += Math.max(0, rowCount - 1) * 6;
    }
    const chrome = (header?.offsetHeight ?? 36) + 7 + 10;
    return { w, h: Math.min(limit.maxH ?? Infinity, Math.max(limit.minH ?? 0, chrome + body)) };
  }
  if (kind === 'pool') return { w, h: Math.max(limit.minH ?? 0, (header?.offsetHeight ?? 36) + 16 + 86) };
  if (kind === 'footage') return { w, h: Math.max(220, (header?.offsetHeight ?? 36) + 184) };
  if (kind === 'track') return { w, h: Math.max(250, (header?.offsetHeight ?? 36) + 214) };
  const body = node.querySelector<HTMLElement>(':scope > .aeb-settings-body, :scope > .aeb-track-sections');
  return { w, h: Math.min(limit.maxH ?? Infinity, Math.max(limit.minH ?? 0, (header?.offsetHeight ?? 36) + (body?.scrollHeight ?? node.scrollHeight - (header?.offsetHeight ?? 36)))) };
}

/** Give each row its usable minimum, then share spare space according to content. */
export function sizeFieldRows(node: HTMLElement): void {
  const grid = node.querySelector<HTMLElement>(':scope > .aeb-card-fields');
  if (!grid || !node.classList.contains('is-sized')) return;
  const fields = Array.from(grid.children).filter((el): el is HTMLElement => el instanceof HTMLElement);
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const joint = node.classList.contains('aeb-canvas-joint') && cols === 2 && fields.length === 3;
  const rows = joint ? 2 : Math.ceil(fields.length / cols);
  if (!rows) return;
  const mins = Array(rows).fill(110) as number[];
  const wants = Array(rows).fill(110) as number[];
  fields.forEach((field, index) => {
    if (joint && index === 2) return;
    const row = joint ? index : Math.floor(index / cols);
    const slot = field.querySelector<HTMLElement>(':scope > .aeb-block-slot');
    const other = field.scrollHeight - (slot?.offsetHeight ?? 0);
    mins[row] = Math.max(mins[row], other + (slot ? Math.min(86, slot.scrollHeight) : 0));
    wants[row] = Math.max(wants[row], other + (slot?.scrollHeight ?? 0));
  });
  if (joint) {
    const mask = fields[2].scrollHeight;
    const shortage = Math.max(0, mask - mins[0] - mins[1] - 6);
    mins[0] += shortage / 2; mins[1] += shortage / 2;
    const wanted = Math.max(0, mask - wants[0] - wants[1] - 6);
    wants[0] += wanted / 2; wants[1] += wanted / 2;
  }
  let spare = Math.max(0, grid.clientHeight - (rows - 1) * 6 - mins.reduce((a, b) => a + b, 0));
  const sizes = [...mins];
  while (spare > .5) {
    const needs = wants.map((want, i) => Math.max(0, want - sizes[i]));
    const total = needs.reduce((a, b) => a + b, 0);
    if (!total) { sizes.forEach((_, i) => { sizes[i] += spare / rows; }); break; }
    const used = Math.min(spare, total);
    sizes.forEach((_, i) => { sizes[i] += used * needs[i] / total; });
    spare -= used;
  }
  grid.style.gridTemplateRows = sizes.map((size) => `${Math.ceil(size)}px`).join(' ');
}
