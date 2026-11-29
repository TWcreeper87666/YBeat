/** Song zone data shared by the arrangement lane and inspector. */
import { create } from 'zustand';
import { $t } from '../i18n';
import { keyOf, uid, useStore } from '../store';
import { audioLocalTime } from '../engine/audioFx';
import { useAutoEdit, type AeZone } from '../engine/autoEditSettings';
import { carveZones, currentZones, editZones } from '../engine/autoEditApply';

export type AeTab = 'feet' | 'style';
export const useAeView = create<{ tab: AeTab }>(() => ({ tab: 'feet' }));

export function zoneSummary(z: AeZone, nameOf: (id: string) => string): string {
  const out: string[] = [];
  if (z.tr === null) out.push($t('不轉場'));
  else if (z.tr) out.push(z.tr.length === 1 ? nameOf(z.tr[0]) : $t('{0} 種轉場', z.tr.length));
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
  editZones((list) => carveZones(list, { id, t0, t1 }));
  return id;
}

/** Timeline keys of the last take whose midpoint falls inside this zone. */
export function zoneItems(z: AeZone): string[] {
  const take = useAutoEdit.getState().lastTake?.id;
  const s = useStore.getState();
  const au = take && s.audios.find((a) => a.take === take);
  if (!au) return [];
  const T = (t: number) => au.start + audioLocalTime(au, t);
  const t0 = T(z.t0), t1 = T(z.t1);
  const inside = (x: { start: number; duration: number; take?: string }) =>
    x.take === take && x.start + x.duration / 2 >= t0 && x.start + x.duration / 2 < t1;
  return [...s.clips.filter(inside).map((c) => keyOf('clip', c.id)),
    ...s.effects.filter(inside).map((f) => keyOf('effect', f.id))];
}

/** Use the same timeline lock action as the original zone editor. */
export function lockZone(z: AeZone): void {
  const keys = zoneItems(z);
  if (!keys.length) return;
  useStore.getState().selectKeys(keys);
  useStore.getState().toggleLockSelected();
}
