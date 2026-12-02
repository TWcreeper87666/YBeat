/** Song zone data shared by the arrangement lane and inspector. */
import { takeById, toggleTakeLock } from '../engine/takes';
import { create } from 'zustand';
import { $t } from '../i18n';
import { keyOf, uid, useStore } from '../store';
import { audioLocalTime } from '../engine/audioFx';
import { useAutoEdit, type AeZone } from '../engine/autoEditSettings';
import { carveZones, currentZones, editZones } from '../engine/autoEditApply';
import { zoneTemplate } from '../engine/aeBlocks';

export type AeTab = 'feet' | 'style';
export const useAeView = create<{ tab: AeTab }>(() => ({ tab: 'feet' }));

export function zoneSummary(z: AeZone, nameOf: (id: string) => string): string {
  const out: string[] = [];
  if (z.tr === null) out.push($t('不轉場'));
  else if (z.tr) {
    const ids = Array.isArray(z.tr) ? z.tr : Object.keys(z.tr.w).filter((id) => z.tr && !Array.isArray(z.tr) && z.tr.w[id] > 0);
    out.push(ids.length === 1 ? nameOf(ids[0]) : $t('{0} 種轉場', ids.length));
  }
  const fx = (z.rules ?? []).filter((r) => r.on).map((r) => nameOf(r.moduleId));
  if (fx.length) out.push(fx.length > 2 ? `${fx.slice(0, 2).join('+')}…` : fx.join('+'));
  if (z.fxRate === 0) out.push($t('關風格特效'));
  else if (z.fxRate !== undefined) out.push(`${$t('特效')} ${Math.round(z.fxRate * 100)}%`);
  if (z.tr !== null && z.trRate !== undefined) out.push(`${$t('轉場')} ${Math.round(z.trRate * 100)}%`);
  if (z.beatsPerShot) out.push(`${z.beatsPerShot}${$t(' 拍')}`);
  if (z.noPop) out.push($t('不跳出'));
  if (z.noSpeed) out.push($t('不變速'));
  return out.join(' · ') || $t('照風格');
}

/** Carve an exact song-time range into the current zones and return its id. */
export function addZone(t0: number, t1: number): string {
  const same = currentZones().list.find((z) => Math.abs(z.t0 - t0) < 1e-3 && Math.abs(z.t1 - t1) < 1e-3);
  if (same) return same.id;
  const id = uid();
  editZones((list) => carveZones(list, { id, t0, t1, ...zoneTemplate(useAutoEdit.getState()) }));
  return id;
}

/** 正在編輯的那一版裡，中點落在這一段的片段、特效 id（那一版自己的時間） */
export function zoneItems(z: AeZone): string[] {
  const take = takeById(useAutoEdit.getState().lastTake?.id);
  const au = take?.audios[0];
  if (!take || !au) return [];
  const T = (t: number) => au.start + audioLocalTime(au, t);
  const t0 = T(z.t0), t1 = T(z.t1);
  const inside = (x: { start: number; duration: number }) => x.start + x.duration / 2 >= t0 && x.start + x.duration / 2 < t1;
  return [...take.clips.filter(inside), ...take.effects.filter(inside)].map((x) => x.id);
}

/** 這一段的東西是不是全部鎖住了 */
export function zoneLocked(z: AeZone): boolean {
  const take = takeById(useAutoEdit.getState().lastTake?.id);
  const ids = new Set(zoneItems(z));
  const items = [...(take?.clips ?? []), ...(take?.effects ?? [])].filter((x) => ids.has(x.id));
  return items.length > 0 && items.every((x) => x.locked);
}

/** 鎖住 / 解鎖這一段（「再一版」保留鎖住的） */
export function lockZone(z: AeZone): void {
  const id = useAutoEdit.getState().lastTake?.id;
  if (id) toggleTakeLock(id, zoneItems(z));
}
