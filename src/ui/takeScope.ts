import { create } from 'zustand';

/** 自動剪輯分頁的獨立播放頭；切回主時間軸時保留原本的時間。 */
export const useTakeScope = create<{ id: string | null; time: number; setTime: (time: number) => void }>((set) => ({
  id: null, time: 0, setTime: (time) => set({ time }),
}));

