/** Show a pixel-matched copy while leaving the React-owned piece in its parent. */
export function liftDraggedCard(card: HTMLElement, x: number, y: number) {
  if (!card.isConnected) return null;
  const rect = card.getBoundingClientRect();
  const width = card.offsetWidth || rect.width;
  const height = card.offsetHeight || rect.height;
  const scale = width ? rect.width / width : 1;
  const originalStyle = card.getAttribute('style');
  const copy = card.cloneNode(true) as HTMLElement;
  const sources = [card, ...card.querySelectorAll<HTMLElement>('*')];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>('*')];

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
  card.style.display = 'none';
  const grabX = x - rect.left, grabY = y - rect.top;
  return {
    move: (clientX: number, clientY: number) => {
      copy.style.transform = `translate3d(${clientX - grabX}px, ${clientY - grabY}px, 0) scale(${scale})`;
    },
    restore: () => {
      copy.remove();
      if (originalStyle === null) card.removeAttribute('style');
      else card.setAttribute('style', originalStyle);
    },
  };
}
