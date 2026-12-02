/** 展開一整塊自動剪輯（主時間軸的操作，另外放：takes.ts 會被底層模組用到） */
import { keyOf, uid, useStore } from '../store';
import { beginHistoryTransaction, endHistoryTransaction } from './history';
import { fxLevel, trackAt, trackIndex } from './tracks';
import { takeById } from './takes';

/**
 * 展開：把這一塊播放範圍裡的東西變成主時間軸上一般的片段 / 特效 / 動畫 / 音訊（不能回頭）。
 * 從這一塊所在的影片軌往下新增軌道（那一版第幾軌 = 新增的第幾軌），不找空軌道；那一版本身不動。
 */
export function expandBlock(blockId: string): boolean {
  const s0 = useStore.getState();
  const block = s0.clips.find((c) => c.id === blockId && c.nest);
  const take = block && takeById(block.nest);
  if (!block || !take) return false;
  const w0 = block.start, w1 = block.start + block.duration, off = block.start - block.in;
  beginHistoryTransaction();
  let ok = false;
  try {
    const st = s0;
    const before = new Set([...s0.clips, ...s0.effects, ...s0.audios].map((x) => x.id));
    const B = trackIndex(st.tracks, 'video', block.trackId);
    const V = take.tracks.video.length;
    for (let k = 0; k < V; k++) st.addTrack('video', B + k);
    const videoIds = useStore.getState().tracks.video.slice(B, B + V).map((t) => t.id);
    const fxAt: string[] = [];
    take.tracks.fx.forEach((_, j) => {
      st.addTrack('fx', useStore.getState().tracks.fx.length, B + fxLevel(take.tracks, j));
      fxAt.push(useStore.getState().tracks.fx.at(-1)!.id);
    });
    const audioAt: string[] = [];
    take.tracks.audio.forEach(() => { st.addTrack('audio'); audioAt.push(useStore.getState().tracks.audio.at(-1)!.id); });
    const fresh = <T extends { id: string; start: number; take?: string }>(x: T) => ({ ...structuredClone(x), id: uid(), start: x.start + off, take: undefined });
    const overlaps = (x: { start: number; duration: number }) => x.start + off < w1 - 1e-4 && x.start + off + x.duration > w0 + 1e-4;
    const clips = take.clips.filter(overlaps).map((c) => ({ ...fresh(c), trackId: videoIds[trackIndex(take.tracks, 'video', c.trackId)] ?? trackAt(useStore.getState().tracks, 'video', B) }));
    const effects = take.effects.filter(overlaps).map((e) => ({ ...fresh(e), trackId: fxAt[trackIndex(take.tracks, 'fx', e.trackId)] ?? fxAt[0] }));
    const audios = take.audios.filter(overlaps).map((a) => ({ ...fresh(a), trackId: audioAt[trackIndex(take.tracks, 'audio', a.trackId)] ?? audioAt[0], link: undefined }));
    const anims = take.anims.filter(overlaps).map((a) => ({ ...fresh(a), trackId: videoIds[trackIndex(take.tracks, 'video', a.trackId)] ?? trackAt(useStore.getState().tracks, 'video', B) }));
    const remapSources = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(remapSources); return; }
      const row = value as Record<string, unknown>;
      if (row.from && typeof row.from === 'object') {
        const from = row.from as Record<string, unknown>;
        for (const [kind, ids] of [['video', videoIds], ['audio', audioAt]] as const) {
          if (Array.isArray(from[kind])) from[kind] = (from[kind] as string[]).map((id) => ids[trackIndex(take.tracks, kind, id)]).filter(Boolean);
        }
      }
      Object.values(row).forEach(remapSources);
    };
    remapSources(clips); remapSources(effects); remapSources(anims);
    useStore.setState((x) => ({
      clips: [...x.clips.filter((c) => c.id !== block.id), ...clips], effects: [...x.effects, ...effects],
      audios: [...x.audios, ...audios], anims: [...x.anims, ...anims],
    }));
    // 播放範圍外的切掉（動畫不能切：有重疊就整個留著）；展開前就在時間軸上的東西不動
    const keys = [...clips.map((c) => keyOf('clip', c.id)), ...effects.map((e) => keyOf('effect', e.id)), ...audios.map((a) => keyOf('audio', a.id))];
    if (keys.length) {
      useStore.getState().selectKeys(keys);
      useStore.getState().splitAtTimes([w0, w1]);
      const keep = (x: { id: string; start: number; duration: number }) =>
        before.has(x.id) || (x.start < w1 - 1e-4 && x.start + x.duration > w0 + 1e-4);
      useStore.setState((x) => ({ clips: x.clips.filter(keep), effects: x.effects.filter(keep), audios: x.audios.filter(keep) }));
    }
    useStore.getState().selectKeys([]);
    ok = true;
  } finally {
    endHistoryTransaction(ok);
  }
  return ok;
}
