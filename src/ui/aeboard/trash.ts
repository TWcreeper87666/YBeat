// 積木畫布右下角的垃圾桶：拖曳方塊 / 卡片放進去 = 刪除
const trashEl = () => document.querySelector<HTMLElement>('.aeb-trash');

export function overTrash(x: number, y: number): boolean {
  const r = trashEl()?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}
/** 拖曳中：游標在垃圾桶上就亮起來；回傳是否在上面 */
export function hoverTrash(x: number, y: number): boolean {
  const on = overTrash(x, y);
  trashEl()?.classList.toggle('drop-target', on);
  return on;
}
export const clearTrash = () => trashEl()?.classList.remove('drop-target');
