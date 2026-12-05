import { LIST, parseKey, useStore, type AnyItem } from '../store';
import { useSession } from '../sessionStore';

/** 選取的時間軸項目：最早的開頭到最晚的結尾 */
export function selectedItemRange(): { a: number; b: number } | null {
  const s = useStore.getState();
  const items = useSession.getState().selected
    .map(parseKey)
    .map(({ type, id }) => (s[LIST[type]] as AnyItem[]).find((item) => item.id === id))
    .filter((item): item is AnyItem => !!item);
  if (!items.length) return null;
  return {
    a: Math.min(...items.map((item) => item.start)),
    b: Math.max(...items.map((item) => item.start + item.duration)),
  };
}
