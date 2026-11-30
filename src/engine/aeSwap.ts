/** 編排分頁的鏡頭「換一個」：挑另一個素材（不跟前後重複）。 */
import type { Footage } from './autoEditSettings';
import type { PlanShot } from './autoEdit';

/** Pick replacement footage for one board shot. The UI supplies the plan and commits the returned pin. */
export function pickBoardShot(
  shots: PlanShot[], index: number, feet: Footage[], seconds: number,
  direction: Record<string, { weight: number }> | null, random: () => number = Math.random,
): { mediaId: string; in: number } | null {
  const shot = shots[index];
  if (!shot) return null;
  const blocked = new Set([shots[index - 1]?.mediaId, shot.mediaId, shots[index + 1]?.mediaId]);
  const options = feet.filter((m) => !blocked.has(m.id) && direction?.[m.id]?.weight !== 0 &&
    (m.kind === 'image' || m.duration + 1e-6 >= seconds));
  if (!options.length) return null;
  const elsewhere = new Set(shots.filter((_, i) => i !== index).map((s) => s.mediaId));
  const fresh = options.filter((m) => !elsewhere.has(m.id));
  const pool = fresh.length ? fresh : options;
  const chosen = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  const room = Math.max(0, chosen.duration - seconds);
  return { mediaId: chosen.id, in: chosen.kind === 'video' ? random() * room : 0 };
}
