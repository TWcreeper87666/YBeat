import { useSession } from '../sessionStore';
import { useAutoEdit, type AeSong } from './autoEditSettings';
import { allTakes } from './takes';
import { colorBlob } from './colorBlob';
import { $t } from '../i18n';
import { uid, usedMediaIds, useStore, type AnimItem, type Media } from '../store';
import { ITEM_TYPES } from './itemTypes';
import { PEAKS_PER_SEC, computePeaks, getAudioBuffer } from './audio';
import { saveMediaBlob } from './project';
import { deleteMediaCache, saveMediaCache, useMediaCache, type MediaCacheEntry } from './mediaCache';
import { detachedMedia, detachedMediaOrder } from './detachedMedia';
import { matteAt, seedMatte } from './matte';
import { beginHistoryTransaction, endHistoryTransaction, isApplyingHistory } from './history';
import { setBusy, toast } from '../ui/uiStore';

function once(el: HTMLElement, ev: string) {
  return new Promise<void>((res, rej) => {
    el.addEventListener(ev, () => res(), { once: true });
    el.addEventListener('error', () => rej(new Error($t('無法讀取檔案'))), { once: true });
  });
}

const MAX_DECODE = 400 * 1024 * 1024; // 太大的影片不預先解碼音訊

async function audioInfo(url: string, size: number) {
  if (size > MAX_DECODE) return { hasAudio: true };
  const buf = await getAudioBuffer(url);
  if (!buf) return { hasAudio: false };
  return { hasAudio: true, peaks: computePeaks(buf), peaksPerSec: PEAKS_PER_SEC, duration: buf.duration };
}

export async function importFile(file: Blob, name: string): Promise<Media | null> {
  const url = URL.createObjectURL(file);
  let video: HTMLVideoElement | null = null;
  let keepUrl = false;
  try {
  const type = file.type;
  if (type.startsWith('image/')) {
    const img = new Image();
    img.src = url;
    await img.decode();
    keepUrl = true;
    return { id: uid(), name, kind: 'image', url, width: img.naturalWidth, height: img.naturalHeight, duration: 3600, hasAudio: false };
  }
  if (type.startsWith('audio/')) {
    const info = await audioInfo(url, file.size);
    if (!info.hasAudio || !info.duration) {
      throw new Error($t('無法解碼音訊'));
    }
    keepUrl = true;
    const id = uid();
    await saveMediaCache(id, { peaks: Float32Array.from(info.peaks ?? []), peaksPerSec: info.peaksPerSec });
    return { id, name, kind: 'audio', url, width: 0, height: 0, duration: info.duration, hasAudio: true };
  }
  if (type.startsWith('video/')) {
    const v = document.createElement('video');
    video = v;
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    await once(v, 'loadedmetadata');
    if (!Number.isFinite(v.duration)) {
      // MediaRecorder 錄的 webm 沒寫長度：seek 到很後面讓瀏覽器算出真實長度
      v.currentTime = 1e9;
      await once(v, 'seeked');
    }
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = Math.round((160 * v.videoHeight) / v.videoWidth);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    /** 畫出 t 秒那格，回傳平均亮度（0~255） */
    const grab = async (t: number) => {
      v.currentTime = t;
      await once(v, 'seeked');
      // seeked 時那格不一定已經解好（直接畫會是黑的）：等它真的出來（最多 300ms）
      const vv = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
      if (vv.requestVideoFrameCallback) await Promise.race([new Promise<void>((r) => vv.requestVideoFrameCallback!(() => r())), new Promise((r) => setTimeout(r, 300))]);
      g.drawImage(v, 0, 0, c.width, c.height);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
      return sum / (px.length / 4);
    };
    // 開頭幾乎全黑（錄影剛開始、淡入）：改用後面比較亮的一格當縮圖
    let best = { t: Math.min(0.1, v.duration / 2), y: 0 };
    best.y = await grab(best.t);
    if (best.y < 12) {
      for (const f of [0.25, 0.5]) {
        const t = v.duration * f;
        const y = await grab(t);
        if (y > best.y) best = { t, y };
        if (y >= 12) break;
      }
      await grab(best.t);
    }
    const info = await audioInfo(url, file.size);
    keepUrl = true;
    const id = uid();
    const thumb = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => b ? resolve(b) : reject(new Error('thumbnail')), 'image/jpeg', 0.7));
    await saveMediaCache(id, { thumb, peaks: info.peaks ? Float32Array.from(info.peaks) : undefined, peaksPerSec: info.peaksPerSec });
    return {
      id, name, kind: 'video', url,
      width: v.videoWidth, height: v.videoHeight, duration: v.duration,
      hasAudio: info.hasAudio,
    };
  }
  return null;
  } finally {
    if (video) { video.removeAttribute('src'); video.load(); }
    if (!keepUrl) URL.revokeObjectURL(url);
  }
}

/** 匯入並存進專案（IndexedDB） */
export async function addMediaBlob(blob: Blob, name: string) {
  const m = await importFile(blob, name);
  if (!m) return null;
  // 存不進去（例如空間不足）就不加進專案，免得重開後變成遺失素材
  try {
    await saveMediaBlob(m.id, blob);
  } catch (e) {
    console.warn($t('素材存檔失敗'), name, e);
    void deleteMediaCache(m.id).catch(() => {});
    URL.revokeObjectURL(m.url);
    toast($t('素材存檔失敗：{0}', name), 'error');
    return null;
  }
  useStore.getState().addMedia(m);
  return m;
}

const capturedJointFrames = new Map<string, Promise<Media | null>>();

/** 把影片指定時間點擷取成隱藏靜態圖片存進專案（段落進場遮罩編輯用，開窗時跟時間軸圖片一樣順） */
export function captureVideoFrameImage(videoMedia: Media, time: number): Promise<Media | null> {
  if (videoMedia.kind === 'image') return Promise.resolve(videoMedia);
  if (videoMedia.kind !== 'video' || !videoMedia.url) return Promise.resolve(null);
  const t = Math.max(0, Math.min(videoMedia.duration || time, time));
  const key = `${videoMedia.id}:${t.toFixed(3)}`;
  const hit = capturedJointFrames.get(key);
  if (hit) return hit;
  const task = (async (): Promise<Media | null> => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = videoMedia.url;
    try {
      await once(v, 'loadedmetadata');
      const target = Math.max(0, Math.min(Number.isFinite(v.duration) ? v.duration : (videoMedia.duration || t), t));
      if (Math.abs((v.currentTime || 0) - target) > 1e-3) {
        v.currentTime = target;
        await once(v, 'seeked');
      } else if (v.readyState < 2) {
        await once(v, 'loadeddata');
      }
      const vv = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
      if (vv.requestVideoFrameCallback && v.readyState < 2) {
        await Promise.race([new Promise<void>((r) => vv.requestVideoFrameCallback!(() => r())), new Promise((r) => setTimeout(r, 200))]);
      }
      const sw = v.videoWidth || videoMedia.width || 1080;
      const sh = v.videoHeight || videoMedia.height || 1920;
      const scale = Math.min(1, 1920 / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(v, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), 'image/webp', 0.94))
        ?? await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), 'image/png'));
      if (!blob) return null;
      const id = uid();
      await saveMediaBlob(id, blob);
      const url = URL.createObjectURL(blob);
      const m: Media = {
        id,
        name: `${videoMedia.name} @${t.toFixed(1)}s`,
        kind: 'image',
        url,
        width: w,
        height: h,
        duration: 3600,
        hasAudio: false,
        hidden: true,
      };
      useStore.getState().addMedia(m);
      const existing = matteAt(videoMedia, t);
      if (existing) seedMatte(m.id, existing.data, true);
      return m;
    } catch {
      capturedJointFrames.delete(key);
      return null;
    } finally {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  })();
  capturedJointFrames.set(key, task);
  return task;
}

/** 一個一個匯入，底部顯示進度（第幾個 / 共幾個、檔名）；each：每個匯入成功的素材（例如放到時間軸） */
export async function addMediaFiles(files: File[], each?: (m: Media) => void): Promise<{ ok: number; bad: string[] }> {
  let ok = 0;
  const bad: string[] = [];
  try {
    for (const [i, f] of files.entries()) {
      if (files.length > 1) setBusy($t('匯入素材 {0}/{1}：{2}', i + 1, files.length, f.name), i / files.length);
      try {
        const m = await addMediaBlob(f, f.name);
        if (m) { ok++; each?.(m); } else bad.push(f.name);
      } catch (e) {
        console.warn($t('匯入失敗'), f.name, e);
        bad.push(f.name);
      }
    }
  } finally {
    if (files.length > 1) setBusy(null);
  }
  return { ok, bad };
}

export async function importFiles(files: FileList | File[]) {
  const { ok, bad } = await addMediaFiles(Array.from(files));
  if (ok) toast($t('已匯入 {0} 個檔案', ok));
  if (bad.length) toast($t('無法匯入：{0}', bad.join($t('、'))), 'error');
}

/** 開啟檔案選擇視窗 */
export function pickFiles(accept = 'video/*,image/*,audio/*', multiple = true): Promise<File[]> {
  return new Promise((res) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => res(Array.from(input.files ?? []));
    input.click();
  });
}

/** 為遺失（或要替換）的素材選一個新檔案，所有使用它的片段都會改用新檔 */
export async function relinkWithPicker(oldId: string) {
  const old = useStore.getState().media.find((m) => m.id === oldId);
  const accept = old?.kind === 'audio' ? 'audio/*,video/*' : old?.kind === 'image' ? 'image/*,video/*' : 'video/*,image/*';
  const [file] = await pickFiles(accept, false);
  if (!file) return;
  try {
    const m = await addMediaBlob(file, file.name);
    if (!m) return toast($t('無法讀取這個檔案'), 'error');
    useStore.getState().relinkMedia(oldId, m.id);
    toast($t('已重新連結「{0}」→「{1}」', old?.name ?? '', m.name));
  } catch {
    toast($t('無法讀取這個檔案'), 'error');
  }
}

/** 色板素材的名稱 */
export const colorName = (hex: string) => $t('色板 {0}', hex.toLowerCase());

/** 純色素材（色板）：已經有同色的就直接用，沒有就產生一張 9:16 純色圖 */
export async function colorMedia(hex: string): Promise<Media | null> {
  const color = hex.toLowerCase();
  const hit = useStore.getState().media.find((m) => m.color === color && !m.missing);
  if (hit) return hit;
  const blob = await colorBlob(color);
  if (!blob) return null;
  const m = await addMediaBlob(blob, colorName(color));
  if (!m) return null;
  const out = { ...m, color };
  useStore.setState({ media: useStore.getState().media.map((x) => (x.id === m.id ? out : x)) });
  return out;
}

/** 從素材庫移除：各版本的引用一定清掉（用到的鏡頭重排）；主時間軸還在用就變成「遺失」，片段保留 */
export function removeMedia(id: string, quiet = false) {
  const s = useStore.getState();
  const m = s.media.find((x) => x.id === id);
  if (!m) return;
  if (!usedMediaIds(s).has(id)) { removeMediaEverywhere([id]); return; }
  beginHistoryTransaction();
  const done = dropMediaFromTakes(new Set([id]));
  useStore.setState({ media: useStore.getState().media.map((x) => (x.id === id ? { ...x, url: '', missing: true } : x)) });
  if (done) void done.finally(() => endHistoryTransaction(true)); else endHistoryTransaction(true);
  if (!quiet) toast($t('「{0}」已移除，使用中的片段標記為遺失', m.name));
}

/** 動畫用到的素材：動畫和位置都保留，素材標成遺失（預覽畫示範圖） */
const animMediaIds = (anims: readonly AnimItem[], ids: Set<string>, out: Set<string>) => {
  for (const a of anims) for (const sl of a.slots) if (sl.mediaId && ids.has(sl.mediaId)) out.add(sl.mediaId);
};
function dropMediaFromTakes(ids: Set<string>): Promise<void> | null {
  const ae = useAutoEdit.getState();
  const active = ae.takes.find((t) => t.id === ae.lastTake?.id);
  const replan = !!active && !(active.song && ids.has(active.song.mediaId)) && (active.clips.some((c) => ITEM_TYPES.clip.mediaRefs(c).some((id) => ids.has(id)))
    || active.anims.some((a) => ITEM_TYPES.anim.mediaRefs(a).some((id) => ids.has(id))));
  if (ae.takes.some((t) => t.song && ids.has(t.song.mediaId))) toast($t('音樂素材已移除，版本仍保留'));
  const cleanSong = (song: AeSong | null): AeSong | null => song && ({ ...song,
    jointCards: song.jointCards?.map((card) => ({ ...card,
      cutout: card.cutout && !ids.has(card.cutout.mediaId) ? card.cutout : undefined,
      cutouts: card.cutouts?.map((cutout) => cutout && !ids.has(cutout.mediaId) ? cutout : null),
    })),
    board: song.board && { ...song.board,
      shots: song.board.shots.filter((s) => !ids.has(s.mediaId)),
    },
    plan: song.plan && { ...song.plan,
      shots: song.plan.shots.filter((s) => !ids.has(s.mediaId)),
      pops: song.plan.pops.filter((p) => !ids.has(p.mediaId) && (!p.revealMediaId || !ids.has(p.revealMediaId)))
        .map((p) => {
          const kept = p.extraMediaIds?.map((id, i) => ({ id, i })).filter(({ id }) => !ids.has(id));
          return { ...p,
            extraMediaIds: kept?.map(({ id }) => id),
            cutoutEdit: p.cutoutEdit && !ids.has(p.cutoutEdit.mediaId) ? p.cutoutEdit : undefined,
            cutoutEdits: p.cutoutEdits && [p.cutoutEdits[0], ...(kept ?? []).map(({ i }) => p.cutoutEdits?.[i + 1] ?? null)]
              .map((edit) => edit && !ids.has(edit.mediaId) ? edit : null),
            subjectOverrides: p.subjectOverrides && [p.subjectOverrides[0] ?? false, ...(kept ?? []).map(({ i }) => p.subjectOverrides?.[i + 1] ?? false)],
          };
        }),
    },
  });
  const takes = ae.takes.map((t) => ({ ...t,
    clips: t.clips.filter((c) => !ITEM_TYPES.clip.mediaRefs(c).some((id) => ids.has(id))),
    audios: t.audios.filter((a) => !ITEM_TYPES.audio.mediaRefs(a).some((id) => ids.has(id))),
    song: cleanSong(t.song ?? null) ?? undefined,
  }));
  useAutoEdit.getState().set({ takes, segs: ae.segs.filter((g) => !ids.has(g.mediaId)),
    mediaSets: ae.mediaSets?.map((ms) => ({ ...ms, segs: ms.segs.filter((g) => !ids.has(g.mediaId)) })),
    song: ae.song && ids.has(ae.song.mediaId) ? null : cleanSong(ae.song) });
  // 正在編輯的那一版：空出來的鏡頭換別的素材（素材庫先更新，等重新準備完再重排）
  if (!replan) return null;
  return new Promise<void>((resolve) => setTimeout(resolve)).then(() => import('./aeBoardEdit')).then(async ({ editBoard, ensurePrep, useAeBoardEdit }) => {
    await ensurePrep();
    const board = useAeBoardEdit.getState().board;
    if (board) await editBoard(board);
  }).catch(() => {});
}

/** 從素材庫與時間軸一起移除。保留 Blob 直到復原紀錄失效，Ctrl+Z 可還原。 */
export function removeMediaEverywhere(ids: string[]): boolean {
  const s = useStore.getState();
  const removing = new Set(ids);
  if (s.clips.some((c) => ITEM_TYPES.clip.mediaRefs(c).some((id) => removing.has(id)) && s.tracks.video.find((t) => t.id === c.trackId)?.locked)
    || s.audios.some((a) => ITEM_TYPES.audio.mediaRefs(a).some((id) => removing.has(id)) && s.tracks.audio.find((t) => t.id === a.trackId)?.locked)) return false;
  beginHistoryTransaction();
  const done = dropMediaFromTakes(removing);
  const clips = s.clips.filter((c) => !ITEM_TYPES.clip.mediaRefs(c).some((id) => removing.has(id)));
  const audios = s.audios.filter((a) => !ITEM_TYPES.audio.mediaRefs(a).some((id) => removing.has(id)));
  const inAnim = new Set<string>();
  animMediaIds(s.anims, removing, inAnim);
  for (const t of useAutoEdit.getState().takes) animMediaIds(t.anims, removing, inAnim);
  s.media.forEach((m, i) => { if (removing.has(m.id) && !inAnim.has(m.id)) { detachedMedia.set(m.id, m); detachedMediaOrder.set(m.id, i); } });
  for (const id of removing) if (!inAnim.has(id)) {
    const entry = useMediaCache.getState().entries[id];
    if (entry) detachedCache.set(id, entry);
    void deleteMediaCache(id).catch(() => {});
  }
  const idsLeft = new Set([...clips.map((c) => c.id), ...audios.map((a) => a.id), ...s.anims.map((a) => a.id), ...s.effects.map((e) => e.id)]);
  const session = useSession.getState();
  const selection = session.selection;
  useSession.setState({
    selected: session.selected.filter((k) => idsLeft.has(k.slice(k.indexOf(':') + 1))),
    selection: selection && 'id' in selection && !idsLeft.has(selection.id) && selection.type !== 'module' ? null : selection,
  });
  useStore.setState({
    media: s.media.flatMap((m) => !removing.has(m.id) ? [m] : inAnim.has(m.id) ? [{ ...m, url: '', missing: true }] : []), clips, audios,
  });
  if (done) void done.finally(() => endHistoryTransaction(true)); else endHistoryTransaction(true);
  return true;
}

/** 時間軸最後一個引用消失時，自動移除來源遺失的素材與色板（色板隨時可以重新產生）；復原時重新顯示。 */
useStore.subscribe((s, prev) => {
  if (s.clips === prev.clips && s.audios === prev.audios && s.anims === prev.anims) return;
  const takes = allTakes();
  const before = usedMediaIds(prev, takes);
  const after = usedMediaIds(s, takes);
  const gone = s.media.filter((m) => (m.missing || m.color) && before.has(m.id) && !after.has(m.id));
  const back = isApplyingHistory() ? [...after].filter((id) => !s.media.some((m) => m.id === id) && detachedMedia.has(id)).map((id) => detachedMedia.get(id)!) : [];
  if (!gone.length && !back.length) return;
  for (const m of gone) {
    detachedMedia.set(m.id, m);
    detachedMediaOrder.set(m.id, s.media.findIndex((x) => x.id === m.id));
    const entry = useMediaCache.getState().entries[m.id];
    if (entry) detachedCache.set(m.id, entry);
    void deleteMediaCache(m.id).catch(() => {});
  }
  const media = s.media.filter((m) => !gone.some((g) => g.id === m.id));
  for (const m of back.sort((a, b) => (detachedMediaOrder.get(a.id) ?? 0) - (detachedMediaOrder.get(b.id) ?? 0))) {
    const entry = detachedCache.get(m.id);
    if (entry) void saveMediaCache(m.id, entry).catch(() => {});
    media.splice(Math.min(media.length, detachedMediaOrder.get(m.id) ?? media.length), 0, m);
    detachedMedia.delete(m.id);
    detachedMediaOrder.delete(m.id);
  }
  useStore.setState({ media });
});

const detachedCache = new Map<string, MediaCacheEntry>();

