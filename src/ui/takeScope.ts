import { create } from 'zustand';
import { useSession } from '../sessionStore';
import { useStore, type Clip } from '../store';

/** 自動剪輯分頁的獨立播放頭；切回主時間軸時保留原本的時間。 */
export const useTakeScope = create<{ id: string | null; time: number; times: Record<string, number>; setTime: (time: number) => void }>((set) => ({
  id: null, time: 0, times: {},
  setTime: (time) => set((s) => ({ time, times: s.id ? { ...s.times, [s.id]: time } : s.times })),
}));

/** 分頁切換時一次設定版本和時間；巢狀片段與 renderer 一樣用 in + (主時間 - start)。 */
export function setTakeScope(id: string | null, clips: Clip[]) {
  const s = useTakeScope.getState();
  if (s.id === id) return;
  const times = s.id ? { ...s.times, [s.id]: s.time } : s.times;
  if (!id) { useTakeScope.setState({ id: null, times }); return; }
  const t = useSession.getState().time;
  const order = useStore.getState().tracks.video.map((x) => x.id);
  const block = clips.filter((c) => c.nest === id && c.start <= t && t < c.start + c.duration)
    .sort((a, b) => order.indexOf(b.trackId) - order.indexOf(a.trackId))[0];
  useTakeScope.setState({ id, time: block ? block.in + (t - block.start) : times[id] ?? 0, times });
}

