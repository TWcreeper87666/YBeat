import { create } from 'zustand';
import type { Media } from '../store';

export interface MediaCacheEntry { thumb?: Blob; peaks?: Float32Array; peaksPerSec?: number }
export function packPeaks(entry: MediaCacheEntry): Blob | undefined {
  if (!entry.peaks) return;
  const bytes = new ArrayBuffer(4 + entry.peaks.byteLength);
  new DataView(bytes).setUint32(0, entry.peaksPerSec || 100, true);
  new Float32Array(bytes, 4).set(entry.peaks);
  return new Blob([bytes], { type: 'application/octet-stream' });
}
export async function unpackPeaks(blob: Blob): Promise<Pick<MediaCacheEntry, 'peaks' | 'peaksPerSec'>> {
  const bytes = await blob.arrayBuffer();
  if (bytes.byteLength < 4 || (bytes.byteLength - 4) % 4) throw new Error('invalid peaks');
  return { peaksPerSec: new DataView(bytes).getUint32(0, true), peaks: new Float32Array(bytes.slice(4)) };
}
interface CacheState {
  entries: Record<string, MediaCacheEntry>;
  urls: Record<string, string>;
  loaded: Record<string, boolean>;
  thumbUrl: (id: string) => string | undefined;
  peaks: (id: string) => Float32Array | undefined;
  peaksPerSec: (id: string) => number;
}
export const useMediaCache = create<CacheState>((_set, get) => ({
  entries: {}, urls: {}, loaded: {},
  thumbUrl: (id) => get().urls[id],
  peaks: (id) => get().entries[id]?.peaks,
  peaksPerSec: (id) => get().entries[id]?.peaksPerSec || 100,
}));

export const thumbOf = (m: Pick<Media, 'id' | 'kind' | 'url'> | undefined): string | undefined =>
  m?.kind === 'image' ? (m.url || undefined) : m ? useMediaCache.getState().thumbUrl(m.id) : undefined;
export const peaksOf = (m: Pick<Media, 'id'> | undefined) => m ? useMediaCache.getState().peaks(m.id) : undefined;
export const peaksPerSecOf = (m: Pick<Media, 'id'> | undefined) => m ? useMediaCache.getState().peaksPerSec(m.id) : 100;

const memory = new Map<string, MediaCacheEntry>();
const pending = new Map<string, Promise<void>>();
function enqueue(id: string, work: () => Promise<void>): Promise<void> {
  const job = (pending.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  pending.set(id, job);
  void job.finally(() => { if (pending.get(id) === job) pending.delete(id); }).catch(() => {});
  return job;
}
let dbp: Promise<IDBDatabase> | undefined;
function db() {
  return dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('ybeat', 4);
    r.onupgradeneeded = () => {
      for (const name of ['media', 'project', 'mediaCache']) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
      if (r.result.objectStoreNames.contains('proxy')) r.result.deleteObjectStore('proxy');
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = undefined; }; resolve(r.result); };
    r.onerror = () => { dbp = undefined; reject(r.error); };
  });
}
function publish(id: string, entry: MediaCacheEntry | undefined) {
  const state = useMediaCache.getState();
  const old = state.urls[id];
  if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
  const entries = { ...state.entries }, urls = { ...state.urls }, loaded = { ...state.loaded, [id]: true };
  if (entry) entries[id] = entry; else delete entries[id];
  if (entry?.thumb) urls[id] = URL.createObjectURL(entry.thumb); else delete urls[id];
  useMediaCache.setState({ entries, urls, loaded });
}
/** Publish a decoded entry immediately; persistence is handled by saveMediaCache. */
export function primeMediaCache(id: string, entry: MediaCacheEntry) { memory.set(id, entry); publish(id, entry); }
export async function loadMediaCache(id: string): Promise<MediaCacheEntry | undefined> {
  if (typeof indexedDB === 'undefined') return memory.get(id);
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = d.transaction('mediaCache', 'readonly').objectStore('mediaCache').get(id);
    r.onsuccess = () => resolve(r.result as MediaCacheEntry | undefined);
    r.onerror = () => reject(r.error);
  });
}
export async function saveMediaCache(id: string, entry: MediaCacheEntry): Promise<void> {
  return enqueue(id, async () => {
  const previous = await loadMediaCache(id).catch(() => undefined);
  const next = { ...previous, ...entry };
  if (typeof indexedDB === 'undefined') memory.set(id, next);
  else {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction('mediaCache', 'readwrite');
      tx.objectStore('mediaCache').put(next, id);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  publish(id, next);
  });
}
export async function deleteMediaCache(id: string): Promise<void> {
  return enqueue(id, async () => {
  if (typeof indexedDB === 'undefined') memory.delete(id);
  else {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction('mediaCache', 'readwrite');
      tx.objectStore('mediaCache').delete(id);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  publish(id, undefined);
  });
}
export async function hydrateMediaCache(ids: Iterable<string>): Promise<void> {
  for (const id of ids) {
    const entry = await loadMediaCache(id).catch(() => undefined);
    publish(id, entry);
  }
}
export function clearMediaCacheMemory() {
  memory.clear();
  for (const url of Object.values(useMediaCache.getState().urls)) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  useMediaCache.setState({ entries: {}, urls: {}, loaded: {} });
}
