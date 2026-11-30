/**
 * 快捷鍵的範圍：最後點的是哪一塊（`data-key-scope`），Delete 這類鍵就給那一塊處理；不用一直保有鍵盤焦點
 * （確認視窗關掉、點了捲軸之後焦點會跑到 body，按 Delete 還是要作用在剛剛選的東西）。
 * 點在對話框、選單裡不算換範圍。
 */
type Handler = (e: KeyboardEvent) => boolean;
let scope: string | null = null;
const handlers = new Map<string, Handler>();

export const keyScope = () => scope;

/** 註冊這一塊的鍵盤處理；回傳 true = 處理掉了（不再往下給時間軸） */
export function onScopeKey(id: string, fn: Handler): () => void {
  handlers.set(id, fn);
  return () => { if (handlers.get(id) === fn) handlers.delete(id); };
}

export function scopeKey(e: KeyboardEvent): boolean {
  const fn = scope ? handlers.get(scope) : undefined;
  return !!fn && fn(e);
}

if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => {
  const el = e.target as Element | null;
  if (!el?.closest || el.closest('.dialog-overlay, .ctxmenu, .overlay')) return;
  scope = el.closest<HTMLElement>('[data-key-scope]')?.dataset.keyScope ?? null;
}, true);
