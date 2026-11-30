/**
 * 拖曳時其他東西不要跟著出現 hover 樣式：按著移動的第一下就把指標捕捉在按下的元素上
 * （瀏覽器只會對捕捉的元素套 :hover）。放開的目標一律用 elementsFromPoint 判斷，不受捕捉影響。
 * 需要「拖過去就觸發」的（開關連刷、選單、原生拖放、輸入框選字）不捕捉。
 */
const SKIP = 'input, textarea, select, [contenteditable], [draggable="true"], .menubar, .ctxmenu, [data-drag-hover]';

export function installDragHover() {
  let down: { id: number; el: Element } | null = null;
  window.addEventListener('pointerdown', (e) => {
    const el = e.target as Element;
    down = e.button === 0 && e.pointerType === 'mouse' && el.closest && !el.closest(SKIP)
      ? { id: e.pointerId, el } : null;
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    if (!(e.buttons & 1)) { down = null; return; }
    const el = down.el;
    down = null;
    // 已經有人捕捉（例如捲軸、曲線編輯）：事件的 target 是那個元素、不在指標底下 → 不搶
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (under && !(e.target as Element).contains(under)) return;
    try { if (el.isConnected && !el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId); } catch { /* 指標已經放開 */ }
  }, true);
  const clear = () => { down = null; };
  window.addEventListener('pointerup', clear, true);
  window.addEventListener('pointercancel', clear, true);
}
