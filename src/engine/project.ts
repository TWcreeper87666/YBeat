import { $t } from '../i18n';
import { afterRelease, pointerHeld } from './pointerHold';
import { create } from 'zustand';
import { useSession } from '../sessionStore';
import { DEFAULT_FORMAT, DEFAULT_TRACKS, makeAudio, projectModuleIds, makeClip, usedMediaIds, uid, useStore, type Clip, type AnimItem, type Media } from '../store';
import type { Module } from '../modules/builtin';
import { historyPath, resetHistory, settleHistory } from './history';
import { clearDetachedMedia } from './detachedMedia';
import { colorBlob } from './colorBlob';
import { usePrefs } from '../prefs';
import { PackError, readPack, writePack, type PackProgress } from './ybeatPack';
import { pruneCaches } from './storageUsage';
import { useAutoEdit } from './autoEditSettings';
import { clearProxyBlobs, deleteProxyBlob, proxyBlobIds } from './proxyStore';
import { validateProject } from './projectValidate';
import { loadUpgradedLocalProject } from './localUpgrade';
import { clearMediaCacheMemory, hydrateMediaCache, loadMediaCache, packPeaks, saveMediaCache, unpackPeaks } from './mediaCache';
import { aeDocOf, docOf, embeddedModulesOf, emptyDoc, sameAeDoc, sameDoc, sameEmbeddedModules, type AeDoc, type ProjectDoc, type Timeline } from './projectDoc';
import { ITEM_ORDER, ITEM_TYPES, LIST, type AnyItem } from './itemTypes';

/** 專案自動存檔：素材檔案（Blob）與時間軸存在 IndexedDB，重新整理不會遺失 */

const DB_NAME = 'ybeat';
let dbp: Promise<IDBDatabase> | null = null;

function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 4);
    r.onupgradeneeded = () => {
      const have = r.result.objectStoreNames;
      if (!have.contains('media')) r.result.createObjectStore('media');
      if (!have.contains('project')) r.result.createObjectStore('project');
      if (!have.contains('mediaCache')) r.result.createObjectStore('mediaCache');
      // 代理檔改存在 ybeat-proxy（proxyStore.ts）
      if (have.contains('proxy')) r.result.deleteObjectStore('proxy');
    };
    r.onsuccess = () => {
      const d = r.result;
      // 清除所有資料要刪掉這個資料庫：讓出連線
      d.onversionchange = () => { d.close(); dbp = null; };
      res(d);
    };
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    if (mode === 'readonly') {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
      return;
    }
    // 寫入：等交易真的完成才算成功（空間不足之類的錯誤會在交易中止時才出現）
    tx.oncomplete = () => res(req.result);
    tx.onabort = tx.onerror = () => rej(tx.error ?? req.error);
  });
}

export const saveMediaBlob = (id: string, blob: Blob) => run('media', 'readwrite', (os) => os.put(blob, id));
export const deleteMediaBlob = (id: string) => run('media', 'readwrite', (os) => os.delete(id)).catch(() => {});
export const loadMediaBlob = (id: string) => run<Blob | undefined>('media', 'readonly', (os) => os.get(id));

interface Saved extends Omit<ProjectDoc, 'anims' | 'markers' | 'format'> {
  anims?: ProjectDoc['anims'];
  markers?: ProjectDoc['markers'];
  format?: ProjectDoc['format'];
  modules?: Module[];
  /** 自動剪輯的素材清單（全部素材 / 自選的片段） */
  autoEdit?: AutoEditPart;
}

export const projectAnims = (data: { anims?: AnimItem[] }): AnimItem[] => data.anims ?? [];

type AutoEditPart = Pick<AeDoc, 'pick' | 'segs'> & Partial<Omit<AeDoc, 'pick' | 'segs'>>;
const autoEditPart = (): AutoEditPart => aeDocOf(useAutoEdit.getState());
/** 載入 / 開新專案：素材清單換成這個專案的（不存在的素材拿掉） */
function setAutoEditPart(p: AutoEditPart | undefined, media: { id: string }[]) {
  const ids = new Set(media.map((m) => m.id));
  const mediaSets = p?.mediaSets?.map((ms) => ({ ...ms, segs: ms.segs.filter((g) => ids.has(g.mediaId)) }));
  const hasDefaultSet = !!p?.defaultMediaSetId && (p.defaultMediaSetId === 'default' || mediaSets?.some((ms) => ms.id === p.defaultMediaSetId));
  const poolIds = new Set(p?.pools?.map((pool) => pool.id) ?? []);
  const defaultPools = p?.defaultPools && Object.fromEntries(Object.entries(p.defaultPools).filter(([, id]) => id && poolIds.has(id))) as AutoEditPart['defaultPools'];
  const values = aeDocOf({ ...useAutoEdit.getState(), ...p,
    pick: p?.pick ?? 'all', segs: p?.segs ?? [], lead: p?.lead ?? null,
    mediaSets,
    defaultMediaSetId: hasDefaultSet ? p!.defaultMediaSetId : undefined,
    defaultMediaSetName: p?.defaultMediaSetName,
    pools: p?.pools, defaultPools: defaultPools && Object.keys(defaultPools).length ? defaultPools : undefined,
    canvas: p?.canvas,
    song: p?.song ?? null, lastTake: p?.lastTake ?? null, takes: p?.takes ?? [],
  });
  useAutoEdit.setState({
    ...values, segs: values.segs.filter((g) => ids.has(g.mediaId)),
    song: values.song && ids.has(values.song.mediaId) ? values.song : null,
  });
}

/** 存檔狀態（顯示在標題列） */
/** savedPath：上次存檔時的復原紀錄路徑（跟目前比 = 還沒存的步數） */
export const useSaveState = create<{ state: 'saved' | 'dirty' | 'saving'; at: number; savedPath: number[] }>(() => ({ state: 'saved', at: Date.now(), savedPath: historyPath() }));

let saveTimer = 0;
let started = false;

/** 上次存檔時的專案內容（物件參照）：復原回這個狀態 = 跟存檔一樣，不用再存 */
type StoreRefs = ProjectDoc & { modules: Module[] };
type SavedRefs = { doc: ProjectDoc; ae: AeDoc; modules: Module[] };
let savedRefs: SavedRefs | null = null;
export const refsOf = (s: StoreRefs): SavedRefs => ({ doc: docOf(s), ae: aeDocOf(useAutoEdit.getState()), modules: embeddedModulesOf(s.modules) });
const sameStore = (a: StoreRefs, b: StoreRefs) => sameDoc(a, b) && sameEmbeddedModules(embeddedModulesOf(a.modules), embeddedModulesOf(b.modules));
export const sameRefs = (a: SavedRefs, b: SavedRefs) => sameDoc(a.doc, b.doc) && sameAeDoc(a.ae, b.ae) && sameEmbeddedModules(a.modules, b.modules);

export const projectModulesForSave = (s: StoreRefs, takes = useAutoEdit.getState().takes): Module[] => {
  const used = projectModuleIds(s, takes);
  return embeddedModulesOf(s.modules).filter((m) => used.has(m.id));
};
export const projectModulesForLoad = (library: Module[], saved: Module[] = []): Module[] =>
  [...library.filter((m) => !m.embedded), ...saved.filter((m) => !m.builtin).map((m) => ({ ...m, embedded: true as const }))];

async function save() {
  useSaveState.setState({ state: 'saving' });
  settleHistory();
  const savedPath = historyPath();
  const s = useStore.getState();
  const refs = refsOf(s);
  const data: Saved = {
    ...docOf(s),
    media: s.media.map((m) => ({ ...m, url: '' })),
    autoEdit: autoEditPart(),
    modules: projectModulesForSave(s),
  };
  try {
    await run('project', 'readwrite', (os) => os.put(data, 'current'));
    savedRefs = refs;
    // 存檔中又有變更：還是未儲存
    const changed = !sameRefs(refsOf(useStore.getState()), refs);
    useSaveState.setState({ state: changed ? 'dirty' : 'saved', at: Date.now(), savedPath });
  } catch (e) {
    console.warn($t('專案存檔失敗'), e);
    useSaveState.setState({ state: 'dirty' });
  }
}

/** 立即存檔（Ctrl+S） */
export function saveNow() {
  clearTimeout(saveTimer);
  return save();
}

const saveSoon = () => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 600);
};

function startAutosave() {
  if (started) return;
  started = true;
  const changed = () => {
    clearTimeout(saveTimer);
    // 復原回存檔時的狀態 = 已儲存
    if (savedRefs && sameRefs(refsOf(useStore.getState()), savedRefs)) return useSaveState.setState({ state: 'saved' });
    useSaveState.setState({ state: 'dirty' });
    if (!usePrefs.getState().autosave) return;
    // 拖曳中不存，放開才存
    if (pointerHeld()) afterRelease(saveSoon);
    else saveTimer = window.setTimeout(save, 600);
  };
  useStore.subscribe((s, p) => { if (!sameStore(s, p)) changed(); });
  // 自動剪輯的素材清單、歌、上一版也存在專案裡
  useAutoEdit.subscribe((s, p) => { if (!sameAeDoc(s, p)) changed(); });
  // 重新打開自動儲存：有沒存的變更就馬上存
  usePrefs.subscribe((s, p) => {
    if (s.autosave && !p.autosave && useSaveState.getState().state === 'dirty') saveSoon();
  });
}

let restored: Promise<void> | null = null;
/** 專案載入完成（還沒開始載入 = 馬上完成） */
export const projectRestored = () => restored ?? Promise.resolve();

export function restoreProject(): Promise<void> {
  return (restored ??= loadProject());
}

async function loadProject() {
  try {
    const data = await loadUpgradedLocalProject(
      () => run<Saved | undefined>('project', 'readonly', (os) => os.get('current')),
      (project) => run('project', 'readwrite', (os) => os.put(project, 'current')),
      saveMediaCache,
    );
    if (data) {
      // 復原紀錄不跨重新載入；清除先前自動隱藏、已無引用的素材 Blob。
      try {
        const keep = new Set(data.media.map((m) => m.id));
        const keys = await run<IDBValidKey[]>('media', 'readonly', (os) => os.getAllKeys());
        for (const id of keys) if (typeof id === 'string' && !keep.has(id)) await deleteMediaBlob(id);
        const pk = await proxyBlobIds().catch(() => []);
        for (const id of pk) if (typeof id === 'string' && !keep.has(id)) await deleteProxyBlob(id);
        await pruneCaches(keep);
      } catch (e) { console.warn($t('素材清理失敗'), e); }
      const media: Media[] = [];
      await hydrateMediaCache(data.media.map((m) => m.id));
      const referenced = usedMediaIds({ clips: data.clips ?? [], audios: data.audios ?? [], anims: data.anims ?? [] }, data.autoEdit?.takes ?? []);
      for (const jc of data.autoEdit?.song?.jointCards ?? []) if (jc.cutout?.mediaId) referenced.add(jc.cutout.mediaId);
      for (const m of data.media) {
        const color = m.color;
        // 色板 / 背景截取圖：沒用到就不載入；色板資料不見會重新產生
        if ((color || m.hidden) && !referenced.has(m.id)) continue;
        let blob = await loadMediaBlob(m.id).catch(() => undefined);
        if (!blob && color) {
          blob = (await colorBlob(color)) ?? undefined;
          if (blob) await saveMediaBlob(m.id, blob).catch(() => {});
        }
        if (!blob) {
          // 檔案不見了：時間軸有用到 → 保留資訊（名稱、長度），標記為遺失，讓使用者重新連結；
          // 沒用到 → 直接不載入（跟刪掉最後一個片段時自動移除遺失素材一樣）
          if (referenced.has(m.id)) media.push({ ...m, url: '', missing: true });
          continue;
        }
        const url = URL.createObjectURL(blob);
        media.push({ ...m, url, missing: false });
      }
      // 片段引用了完全不存在的素材 → 補一筆遺失紀錄，才能在素材庫看到並重新連結
      const known = new Set(media.map((m) => m.id));
      for (const c of [...(data.clips ?? []), ...(data.audios ?? [])]) {
        if ((c as Clip).text || known.has(c.mediaId)) continue;
        known.add(c.mediaId);
        const isAudio = (data.audios ?? []).some((a) => a.mediaId === c.mediaId);
        media.push({ id: c.mediaId, name: $t('未知素材'), kind: isAudio ? 'audio' : 'video', url: '', width: 1080, height: 1920, duration: c.duration, hasAudio: isAudio, missing: true });
      }
      useStore.setState({ ...docOf({ ...emptyDoc(), ...data, media,
        clips: (data.clips ?? []).map((c) => makeClip(c)), effects: data.effects ?? [],
        audios: (data.audios ?? []).map((a) => makeAudio(a)), anims: projectAnims(data),
        markers: data.markers ?? [], tracks: data.tracks ?? DEFAULT_TRACKS(), format: data.format ?? DEFAULT_FORMAT,
      }), modules: projectModulesForLoad(useStore.getState().modules, data.modules) });
      resetProjectSession();
      setAutoEditPart(data.autoEdit, media);
    }
  } catch (e) {
    console.warn($t('讀取專案失敗'), e);
  }
  resetHistory();
  savedRefs = refsOf(useStore.getState());
  useSaveState.setState({ state: 'saved', savedPath: historyPath() });
  startAutosave();
}

export function resetProjectSession() {
  useSession.setState({ time: 0, playing: false, loop: null });
}

export function applyImportedProjectState(next: Parameters<typeof useStore.setState>[0]) {
  useSession.setState({ selection: null, selected: [] });
  useStore.setState(next);
  resetProjectSession();
}

export async function newProject() {
  clearDetachedMedia();
  clearMediaCacheMemory();
  useSession.setState({ selection: null, selected: [] });
  useStore.setState({ ...emptyDoc(), modules: projectModulesForLoad(useStore.getState().modules) });
  resetProjectSession();
  setAutoEditPart(undefined, []);
  resetHistory();
  await run('media', 'readwrite', (os) => os.clear()).catch(() => {});
  await clearProxyBlobs();
  await pruneCaches(new Set());
  await saveNow();
}

/** 模組存在 store（跨專案共用）；專案包只附上用到的自訂模組，讓別台電腦打得開 */
export const packProject = (s: ReturnType<typeof useStore.getState>): Saved => {
  const used = projectModuleIds(s, useAutoEdit.getState().takes);
  return {
    ...docOf(s),
    media: s.media.map((m) => ({ ...m, url: '' })),
    modules: s.modules.filter((m) => !m.builtin && used.has(m.id)),
    autoEdit: autoEditPart(),
  };
};

export function relinkProjectModule(project: Saved, from: string, to: string): Saved {
  const relinkTimeline = <T extends Timeline>(timeline: T): T => {
    const next = { ...timeline };
    for (const type of ITEM_ORDER) {
      const key = LIST[type];
      (next as unknown as Record<string, AnyItem[]>)[key] = (timeline[key] as AnyItem[]).map((item) =>
        (ITEM_TYPES[type].relinkModule as (item: AnyItem, from: string, to: string) => AnyItem)(item, from, to));
    }
    return next;
  };
  return { ...project, ...relinkTimeline(project as Timeline),
    autoEdit: project.autoEdit ? { ...project.autoEdit, takes: project.autoEdit.takes?.map(relinkTimeline) } : undefined,
  };
}

export function resolveImportedModules(project: Saved, library: Module[], makeId = () => uid()): { project: Saved; modules: Module[] } {
  const modules: Module[] = [];
  for (const m of project.modules ?? []) {
    if (m.builtin) continue;
    const existing = library.find((x) => x.id === m.id);
    if (existing?.code === m.code && existing.kind === m.kind) continue;
    let id = m.id;
    if (existing) {
      do { id = `${m.kind}-${makeId()}`; } while (library.some((x) => x.id === id) || modules.some((x) => x.id === id) || project.modules?.some((x) => x.id === id));
      project = relinkProjectModule(project, m.id, id);
    }
    modules.push({ ...m, id, embedded: true });
  }
  return { project, modules: [...library.filter((m) => !m.embedded), ...modules] };
}

/** 可攜專案包：時間軸、模組及所有可用素材放進同一個檔案（格式見 ybeatPack.ts）。 */
export async function exportProjectPack(onProgress?: PackProgress): Promise<Blob> {
  const s = useStore.getState();
  const project = packProject(s);
  const media: { id: string; blob: Blob }[] = [];
  onProgress?.(0, s.media.length * 2);
  for (const [i, m] of s.media.entries()) {
    const blob = await loadMediaBlob(m.id);
    if (blob) media.push({ id: m.id, blob });
    onProgress?.(i + 1, s.media.length * 2);
  }
  const cache: { path: string; blob: Blob }[] = [];
  for (const m of s.media) {
    const entry = await loadMediaCache(m.id);
    if (entry?.thumb) cache.push({ path: `cache/${m.id}.thumb`, blob: entry.thumb });
    const peaks = entry && packPeaks(entry);
    if (peaks) cache.push({ path: `cache/${m.id}.peaks`, blob: peaks });
  }
  return writePack(project, media, (done) => { if (done) onProgress?.(s.media.length + done, s.media.length * 2); }, cache);
}

/** 先驗證整包（含素材雜湊），再取代目前專案；失敗時目前專案不動。 */
export async function importProjectPack(file: Blob, onProgress?: PackProgress): Promise<void> {
  let pack: Awaited<ReturnType<typeof readPack>>;
  try {
    pack = await readPack(file, onProgress);
  } catch (e) {
    if (e instanceof PackError) { console.warn('ybeat pack:', e.message); throw new Error($t('無效的專案包')); }
    throw e;
  }
  let project: Saved;
  try { project = validateProject(pack.manifest.project); }
  catch (e) { throw new Error($t('專案欄位錯誤：{0}', e instanceof Error ? e.message : 'project')); }
  const ids = new Set(project.media.map((m) => m.id));
  if ([...pack.blobs.keys()].some((id) => !ids.has(id))) throw new Error($t('無效的專案包'));
  const cacheEntries = new Map<string, { thumb?: Blob; peaks?: Float32Array; peaksPerSec?: number }>();
  for (const [path, blob] of pack.cache) {
    const match = /^cache\/(.+)\.(thumb|peaks)$/.exec(path);
    if (!match || !ids.has(match[1])) throw new Error($t('無效的專案包'));
    const entry = cacheEntries.get(match[1]) ?? {};
    if (match[2] === 'thumb') entry.thumb = blob;
    else Object.assign(entry, await unpackPeaks(blob));
    cacheEntries.set(match[1], entry);
  }
  const resolved = resolveImportedModules(project, useStore.getState().modules);
  project = resolved.project;
  const decoded = pack.blobs;
  const media: Media[] = project.media.map((m) => ({ ...m, url: '', missing: !decoded.has(m.id) }));
  const next = {
    ...docOf({ ...emptyDoc(), ...project, media, clips: project.clips.map(makeClip),
      audios: project.audios.map(makeAudio), anims: projectAnims(project),
      markers: project.markers ?? [], format: project.format ?? DEFAULT_FORMAT }),
    // 專案包附的自訂模組補進 store；同 id 的保留使用者自己的
    modules: resolved.modules,
  };
  clearTimeout(saveTimer);
  clearDetachedMedia();
  const old = useStore.getState().media;
  const d = await db();
  clearMediaCacheMemory();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction('media', 'readwrite');
    const os = tx.objectStore('media');
    os.clear();
    for (const [id, blob] of decoded) os.put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  await run('mediaCache', 'readwrite', (os) => os.clear());
  for (const [id, entry] of cacheEntries) await saveMediaCache(id, entry);
  for (const m of media) { const blob = decoded.get(m.id); if (blob) m.url = URL.createObjectURL(blob); }
  for (const m of old) if (m.url.startsWith('blob:')) URL.revokeObjectURL(m.url);
  applyImportedProjectState(next);
  setAutoEditPart(project.autoEdit, media);
  resetHistory();
  await pruneCaches(ids);
  await saveNow();
}
