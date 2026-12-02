import React from 'react';
import { $t, displayName } from '../../i18n';
import { useStore } from '../../store';
import { currentZones, editZones, songSource, zoneBeat } from '../../engine/autoEditApply';
import { blockLocked, rerollZone, zoneTemplate, type BlockRow } from '../../engine/aeBlocks';
import { editZoneCells, useAeBoardEdit, type BoardSelection, type BoardView } from '../../engine/aeBoardEdit';
import type { AeBoard, AeZone } from '../../engine/autoEditSettings';
import { useAutoEdit } from '../../engine/autoEditSettings';
import type { EditPlan } from '../../engine/autoEdit';
import { openMenu } from '../uiStore';
import { peaksOf, peaksPerSecOf, thumbOf, useMediaCache } from '../../engine/mediaCache';

type Props = { data: BoardView; board: AeBoard; plan: EditPlan; view: [number, number]; width: number;
  rowIds: string[]; selection: BoardSelection; select: (selection: BoardSelection) => void;
  render: (contents: React.ReactNode[]) => React.ReactNode };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const rowOf = (id: string): BlockRow => id as BlockRow;

/** One column per song section; every setting cell owns its seed and lock. */
export function BlockRows({ data, board, plan, view, width, rowIds, selection, select, render }: Props) {
  useMediaCache((s) => s.entries);
  const st = useAutoEdit();
  const modules = useStore((s) => s.modules);
  const source = songSource(useStore.getState(), data.song);
  const zones = data.song.zones ?? currentZones().list;
  const span = view[1] - view[0];
  const px = (b: number) => (b - view[0]) * width / span;
  const box = (a: number, b: number): React.CSSProperties => ({ left: px(a), width: Math.max(2, px(b) - px(a)) });
  const name = (id: string) => displayName(modules.find((m) => m.id === id)?.name ?? id);
  const boundaries = zones.map((z) => ({ z, b0: zoneBeat(z.t0, source?.beats ?? [], data.song.b), b1: zoneBeat(z.t1, source?.beats ?? [], data.song.b) }))
    .filter(({ b0, b1 }) => b1 > view[0] && b0 < view[1]);
  const edit = (id: string, row: string, change: (z: AeZone) => AeZone) => {
    const target = zones.find((z) => z.id === id);
    if (!target || blockLocked(target, rowOf(row), board.locks)) return;
    void editZoneCells(() => editZones((list) => list.map((z) => z.id === id ? change(z) : z)), row);
  };
  const lock = (id: string, row: string) => {
    void editZoneCells(() => editZones((list) => list.map((z) => z.id !== id ? z : {
      ...z, locks: z.locks?.includes(row) ? z.locks.filter((v) => v !== row) : [...(z.locks ?? []), row],
    })), row);
  };
  const menu = (e: React.MouseEvent, z: AeZone, row: string) => {
    e.preventDefault();
    if (row === 'joints') { select({ kind: 'joint', zoneId: z.id }); return; }
    const locked = blockLocked(z, rowOf(row), board.locks);
    openMenu(e.clientX, e.clientY, [
      { label: $t('重抽'), disabled: locked, action: () => edit(z.id, row, (old) => rerollZone(old, row === 'zones' ? 'all' : row === 'fx-group' ? 'fx' : row.startsWith('fx:') ? row as `fx:${string}` : row as 'cuts' | 'tr' | 'speed' | 'shots')) },
      { label: $t(locked ? '解鎖' : '鎖住'), action: () => lock(z.id, row) },
    ]);
  };
  const cell = (z: AeZone, row: string, a: number, b: number, body: React.ReactNode, title?: string) => {
    const on = selection?.kind === 'cell' && selection.zoneId === z.id && selection.row === row ||
      selection?.kind === 'column' && selection.zoneId === z.id && row === 'zones' ||
      selection?.kind === 'joint' && selection.zoneId === z.id && row === 'joints';
    const locked = blockLocked(z, rowOf(row), board.locks);
    return <button key={`${row}:${z.id}`} type="button" className={`aeb-table-cell ${on ? 'on' : ''} ${locked ? 'locked' : ''}`}
      data-ae-row={row} data-ae-zone={z.id} style={box(a, b)} title={title} onClick={(e) => { e.stopPropagation(); select(row === 'zones' || row === 'fx-group' ? { kind: 'column', zoneId: z.id }
        : row === 'joints' ? { kind: 'joint', zoneId: z.id } : { kind: 'cell', zoneId: z.id, row }); }}
      onContextMenu={(e) => menu(e, z, row)}>{body}</button>;
  };
  const contents = rowIds.map((row) => {
    if (row === 'ruler') return null;
    const parts: React.ReactNode[] = [];
    for (const { z, b0, b1 } of boundaries) {
      const block = z.cuts && z.speed && z.fx && z.seeds && z.tr && !Array.isArray(z.tr)
        ? z : { ...zoneTemplate(st), ...z };
      const tr = block.tr && !Array.isArray(block.tr) ? block.tr : zoneTemplate(st).tr;
      const cut = block.cuts ?? zoneTemplate(st).cuts;
      const speed = block.speed ?? zoneTemplate(st).speed;
      if (row === 'zones') parts.push(cell(z, row, b0, b1, <><strong>{z.id.startsWith('auto:') ? $t('樂段') : $t('分段')}</strong> {Math.round(b0 + 1)}–{Math.round(b1)}</>));
      else if (row === 'music') {
        const media = useStore.getState().media.find((m) => m.id === data.song.mediaId);
        const peaks = peaksOf(media), rate = peaksPerSecOf(media);
        parts.push(<div key={z.id} className="aeb-table-music" style={box(b0, b1)}>
          {source && peaks && Array.from({ length: Math.max(1, Math.ceil((b1 - b0) * 4)) }, (_, i) => {
            const beat = b0 + i / 4, t = data.song.a + source.time(beat);
            const value = peaks[Math.floor(t * rate)] ?? 0;
            return <i key={i} style={{ left: `${i * 25 / Math.max(1e-6, b1 - b0)}%`, height: `${Math.max(2, Math.min(100, value * 100))}%` }} />;
          })}</div>);
      }
      else if (row === 'energy') {
        const values = data.music?.energy.slice(Math.floor(b0), Math.ceil(b1)) ?? [];
        const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
        parts.push(cell(z, row, b0, b1, <span className="aeb-energy-meter" style={{ width: pct(mean) }} />));
      } else if (row === 'shots') {
        for (const shot of plan.shots.filter((s) => s.b0 >= b0 && s.b0 < b1 && s.b1 > view[0] && s.b0 < view[1])) {
          const media = data.media.find((m) => m.id === shot.mediaId);
          const thumb = thumbOf(media);
          parts.push(<button key={shot.b0} type="button" className={`aeb-table-cell aeb-shot ${selection?.kind === 'shot' && selection.beats[0] === shot.b0 ? 'on' : ''}`}
            data-b0={shot.b0} style={box(shot.b0, shot.b1)} title={media?.name ?? shot.mediaId}
            onClick={(e) => { e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] }); }}>
            {thumb && <img src={thumb} alt="" />}<span>{media?.name ?? shot.mediaId}</span></button>);
        }
      } else if (row === 'cuts') parts.push(cell(z, row, b0, b1, cut.mode === 'beats' ? `${cut.beats ?? 2} ${$t('拍')}` : cut.mode === 'drum' ? $t('鼓點') : $t('能量')));
      else if (row === 'tr') parts.push(cell(z, row, b0, b1, `${Object.values(tr.w).filter((w) => w > 0).length} · ${pct(tr.rate)}`));
      else if (row === 'speed') parts.push(cell(z, row, b0, b1, `${Object.values(speed.w).filter((w) => w > 0).length} · ${pct(speed.rate)}`));
      else if (row === 'fx-group') parts.push(cell(z, row, b0, b1, `${block.fx?.length ?? 0} ${$t('特效層')}`));
      else if (row === 'joints' && b0 > 0) {
        const joint = data.song.joints?.[z.id];
        parts.push(cell(z, row, b0, Math.min(b1, b0 + Math.max(.5, 36 * span / width)), joint?.on ? '◆' : '◇', $t('段落接點')));
      } else if (row.startsWith('fx:')) {
        const id = row.slice(3), rule = block.fx?.find((r) => r.moduleId === id);
        parts.push(cell(z, row, b0, b1, rule ? `${name(id)} · ${pct(rule.chance)}` : '＋'));
      }
    }
    return <div key={row} className={`aeb-row aeb-table-row aeb-table-${row.split(':')[0]}`}>{parts}</div>;
  });
  return <>{render(contents)}</>;
}
