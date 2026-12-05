/**
 * 拖曳時跟著指標走的副本（原本的元件留在 React 管理的位置）。
 * 副本外面重建一串跟來源祖先同 class / 屬性的 display:contents 外框：不產生盒子，但專案的
 * CSS 選擇器（.aeb-canvas … .aeb-piece）照樣套用，所以不用逐個元素複製算好的樣式（大卡片會卡）。
 * 只凍結最外層的寬高，裡面照原本的寬度排版。
 * scale：來源目前被縮放的倍率（積木畫布 = 畫布縮放；沒縮放 = 1）。
 */
export function liftDraggedCard(card: HTMLElement, x: number, y: number, hideSource = true, sourceScale = 1) {
  if (!card.isConnected) return null;
  const rect = card.getBoundingClientRect();
  let scale = sourceScale;
  // 用有小數的寬高：整數寬度會讓文字多換一行
  const width = rect.width / scale;
  const height = rect.height / scale;
  const originalDisplay = card.style.display;
  const copy = card.cloneNode(true) as HTMLElement;
  // cloneNode 不帶表單的目前值、canvas 的內容
  const sources = card.querySelectorAll<HTMLElement>('input, select, textarea, canvas');
  const copies = copy.querySelectorAll<HTMLElement>('input, select, textarea, canvas');
  sources.forEach((source, index) => {
    const target = copies[index];
    if (source instanceof HTMLSelectElement && target instanceof HTMLSelectElement) target.value = source.value;
    else if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
      target.value = source.value;
      target.checked = source.checked;
    } else if (source instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) target.value = source.value;
    else if (source instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement && source.width && source.height)
      target.getContext('2d')?.drawImage(source, 0, 0);
  });

  // 祖先外框：同標籤、同屬性（不含 id / style），inline 只留 CSS 變數
  let shell: HTMLElement | null = null, inner: HTMLElement | null = null;
  for (let anc = card.parentElement; anc && anc !== document.body && anc !== document.documentElement; anc = anc.parentElement) {
    const el = document.createElement(anc.tagName);
    for (const attr of anc.attributes) if (attr.name !== 'id' && attr.name !== 'style') el.setAttribute(attr.name, attr.value);
    for (const name of anc.style) if (name.startsWith('--')) el.style.setProperty(name, anc.style.getPropertyValue(name));
    el.style.setProperty('display', 'contents', 'important');
    if (shell) el.appendChild(shell); else inner = el;
    shell = el;
  }

  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  Object.assign(copy.style, {
    position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto',
    width: `${width}px`, height: `${height}px`, minWidth: `${width}px`, maxWidth: `${width}px`, minHeight: '0px', maxHeight: 'none',
    margin: '0', flex: 'none', zIndex: 'var(--z-drag)', pointerEvents: 'none', boxSizing: 'border-box',
    transformOrigin: 'top left', translate: 'none', scale: 'none', rotate: 'none', visibility: 'visible',
  });
  copy.classList.add('dragging-actual-card');
  (inner ?? document.body).appendChild(copy);
  if (shell) document.body.appendChild(shell);
  const root = shell ?? copy;
  // 外框跟來源有一樣的 class / data 屬性：全域查詢要用 :not([data-drag-shell] *) 排除
  root.setAttribute('data-drag-shell', '');
  if (hideSource) card.style.display = 'none';
  const grabX = (x - rect.left) / scale;
  const grabY = (y - rect.top) / scale;
  let lastX = x, lastY = y;
  const render = () => {
    copy.style.transform = `translate3d(${lastX - grabX * scale}px, ${lastY - grabY * scale}px, 0) scale(${scale})`;
  };
  render();
  return {
    move: (clientX: number, clientY: number) => {
      lastX = clientX; lastY = clientY;
      render();
    },
    setScale: (next: number) => { scale = next; render(); },
    restore: () => {
      root.remove();
      if (hideSource) card.style.display = originalDisplay;
    },
  };
}
