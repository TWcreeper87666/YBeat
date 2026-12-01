/** Listen until pointerup or pointercancel. Caller retains any drag-specific cleanup. */
export function listenPointerDrag(options: {
  target?: HTMLElement;
  pointerId?: number;
  onMove: (event: PointerEvent) => void;
  onEnd?: (event: PointerEvent) => void;
}): () => void {
  const target = options.target ?? window;
  if (options.target && options.pointerId !== undefined) options.target.setPointerCapture(options.pointerId);
  let active = true;
  const cancel = () => {
    if (!active) return;
    active = false;
    target.removeEventListener('pointermove', options.onMove as EventListener);
    target.removeEventListener('pointerup', end as EventListener);
    if (options.target) target.removeEventListener('pointercancel', end as EventListener);
  };
  const end = (event: PointerEvent) => { cancel(); options.onEnd?.(event); };
  target.addEventListener('pointermove', options.onMove as EventListener);
  target.addEventListener('pointerup', end as EventListener);
  if (options.target) target.addEventListener('pointercancel', end as EventListener);
  return cancel;
}
