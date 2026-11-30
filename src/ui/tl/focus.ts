let focused: string | null = null;
export const focusedTimeline = () => focused;
export const setFocusedTimeline = (id: string | null) => { focused = id; };
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => {
  focused = (e.target as Element | null)?.closest?.<HTMLElement>('[data-timeline-id]')?.dataset.timelineId ?? null;
}, true);
