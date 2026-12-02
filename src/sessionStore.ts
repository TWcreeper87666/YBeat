import { create } from 'zustand';
import { PPS_MAX, PPS_MIN } from './engine/rulerTicks';
import { projectDuration, useStore, type Selection, type TrackKind, type ItemType, type AnyItem } from './store';

export type LeftTab = 'media' | 'transition' | 'effect' | 'remap' | 'editor';
export type Exporting = { progress: number; cancel: boolean; t: number; a: number; b: number; eta?: number; prep?: boolean } | null;

export type SessionFields = {
  selection: Selection;
  selected: string[];
  clipboard: { items: { type: ItemType; item: AnyItem }[] } | null;
  activeTrack: { kind: TrackKind; id: string } | null;
};

interface SessionState extends SessionFields {
  time: number;
  playing: boolean;
  loop: { a: number; b: number } | null;
  pps: number;
  snap: boolean;
  leftTab: LeftTab;
  /** 匯出中：t 是正在輸出的影格時間，a 到 b 是匯出範圍。 */
  exporting: Exporting;
  /** 時間軸的上下顯示方式，由版面設定同步。 */
  upperAt: 'top' | 'bottom';
  setTime(t: number): void;
  setPlaying(p: boolean): void;
  togglePlay(): void;
  setLoop(l: { a: number; b: number } | null): void;
  setPps(p: number): void;
  setSnap(s: boolean): void;
  setLeftTab(t: LeftTab): void;
}

export const useSession = create<SessionState>((set, get) => ({
  selection: null,
  selected: [],
  clipboard: null,
  activeTrack: null,
  time: 0,
  playing: false,
  loop: null,
  pps: 120,
  snap: true,
  leftTab: 'media',
  exporting: null,
  upperAt: 'bottom',
  setTime: (t) => set({ time: Math.max(0, t) }),
  setPlaying: (p) => set({ playing: p }),
  togglePlay: () => {
    const s = get();
    if (!s.playing && !s.loop && s.time >= projectDuration(useStore.getState()) - 1e-3) set({ time: 0 });
    if (!s.playing && s.loop && s.time >= s.loop.b - 2 / 60) set({ time: s.loop.a });
    set({ playing: !s.playing });
  },
  setLoop: (l) => set(l ? { loop: l, time: l.a, playing: true } : { loop: null }),
  setPps: (p) => set({ pps: Math.min(PPS_MAX, Math.max(PPS_MIN, p)) }),
  setSnap: (snap) => set({ snap }),
  setLeftTab: (t) => set({ leftTab: t }),
}));
