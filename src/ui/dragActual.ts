/** Show a pixel-matched copy while leaving the React-owned piece in its parent. */
export function liftDraggedCard(card: HTMLElement, x: number, y: number, hideSource = true) {
  if (!card.isConnected) return null;
  const rect = card.getBoundingClientRect();
  const width = card.offsetWidth || rect.width;
  const height = card.offsetHeight || rect.height;
  let scale = width ? rect.width / width : 1;
  const originalDisplay = card.style.display;
  const copy = card.cloneNode(true) as HTMLElement;
  const sources = [card, ...card.querySelectorAll<HTMLElement>('*')];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  sources.forEach((source, index) => {
    const target = copies[index];
    if (source instanceof HTMLSelectElement && target instanceof HTMLSelectElement) target.value = source.value;
    else if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
      target.value = source.value;
      target.checked = source.checked;
    } else if (source instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) target.value = source.value;
  });

  // Section selectors stop applying in body, so preserve their rendered styles.
  sources.forEach((source, index) => {
    const target = copies[index];
    if (!target) return;
    const computed = getComputedStyle(source);
    const properties: [string, string][] = [];
    for (let i = 0; i < computed.length; i++) {
      const name = computed.item(i);
      properties.push([name, computed.getPropertyValue(name)]);
    }
    for (const [name, value] of properties) target.style.setProperty(name, value);
    // Computed flex values can resolve again after the clone leaves its container.
    // Freeze the rendered box of each HTML child, including query-hidden controls.
    if (source instanceof HTMLElement) {
      const boxWidth = source.offsetWidth;
      const boxHeight = source.offsetHeight;
      target.style.setProperty('box-sizing', 'border-box');
      target.style.setProperty('flex', 'none');
      target.style.setProperty('width', `${boxWidth}px`);
      target.style.setProperty('height', `${boxHeight}px`);
      target.style.setProperty('min-width', `${boxWidth}px`);
      target.style.setProperty('max-width', `${boxWidth}px`);
    }
  });

  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  Object.assign(copy.style, {
    position: 'fixed', left: '0px', top: '0px', width: `${width}px`, height: `${height}px`,
    margin: '0', zIndex: '1000000', pointerEvents: 'none', boxSizing: 'border-box',
    transformOrigin: 'top left',
  });
  copy.classList.add('dragging-actual-card');
  document.body.appendChild(copy);
  if (hideSource) card.style.display = 'none';
  const grabX = scale ? (x - rect.left) / scale : 0;
  const grabY = scale ? (y - rect.top) / scale : 0;
  let lastX = x, lastY = y;
  const render = () => {
    copy.style.transform = `translate3d(${lastX - grabX * scale}px, ${lastY - grabY * scale}px, 0) scale(${scale})`;
  };
  return {
    move: (clientX: number, clientY: number) => {
      lastX = clientX; lastY = clientY;
      render();
    },
    setScale: (next: number) => { scale = next; render(); },
    restore: () => {
      copy.remove();
      if (hideSource) card.style.display = originalDisplay;
    },
  };
}
