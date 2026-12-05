import { $t } from '../../i18n';
import React from 'react';

import { ArrowLeftRight, Camera, Clapperboard, Gauge, Scissors, Sparkles } from 'lucide-react';

import { displayName } from '../../i18n';
import { useStore } from '../../store';

import { type AeLooseBlock, type AeZone } from '../../engine/autoEditSettings';

import { SPEED_NAMES, type SpeedVariant } from '../../engine/speedRamp';
import { animDisplayName } from '../PopPicker';

import { fxCombo } from '../../prefs';

export const JOINT = 420, BETWEEN = 120, PX_PER_SEC = 16;
export const JOINT_TOP = 0, TRACK_TOP = 400, ZONE_TOP = 870, TRACK_H = 310;
export const defaultWidthFor = (zone: AeZone) => Math.max(640, Math.min(760, 600 + (zone.t1 - zone.t0) * 6));
export const bezierV = (x0: number, y0: number, x1: number, y1: number, dir0: 1 | -1 = 1) => {
  const dy = Math.max(36, Math.abs(y1 - y0) * 0.45);
  return `M ${x0} ${y0} C ${x0} ${y0 + dir0 * dy}, ${x1} ${y1 - dir0 * dy}, ${x1} ${y1}`;
};
export type BlockKind = 'tr' | 'fx' | 'speed' | 'pop';
export type BlockToken = { kind: BlockKind; value: string; label: string; detachedId?: string; fromZone?: string; fromJoint?: string; fromPool?: string;
  weight?: number; percent?: number; fx?: AeZone['fx'][number] };
export type LooseBlock = AeLooseBlock;
export type DropHint = { zoneId: string; kind: BlockKind; index: number; locked: boolean; joint?: boolean; pool?: boolean };
export type PieceDrag = { token: BlockToken; drop: DropHint | null };
export type Point = { x: number; y: number };
export type Size = { w?: number; h?: number };
export type CanvasSizeKind = 'footage' | 'pool' | 'zone' | 'joint' | 'track' | 'loose';
// Header widths include grip/icon, gaps, an ellipsized title, badge and action buttons.
// Heights account for the 36px header plus at least one usable row or empty slot.
export const CANVAS_SIZE_LIMITS: Record<CanvasSizeKind, { minW: number; maxW: number; minH?: number; maxH?: number }> = {
  // Footage body contains the media chooser; 350 leaves room for its controls below the title.
  footage: { minW: 350, maxW: 760, minH: 100, maxH: 1400 },
  // Card borders (2) + header (36) + body padding (6 + 8) + one 35px piece slot.
  pool: { minW: 310, maxW: 640, minH: 60, maxH: 1400 },
  // Zone and joint stack fields in one column below 540px.
  zone: { minW: 290, maxW: 920, minH: 90, maxH: 1400 },
  // The joint mask follows the other fields in the narrow layout.
  joint: { minW: 290, maxW: 640, minH: 90, maxH: 1400 },
  // Track stacks title, energy, music and shot lanes; 350 leaves room across the lanes.
  track: { minW: 350, maxW: 4000, minH: 120, maxH: 1400 },
  // Loose pieces have only width: label, slider/select, number and delete control.
  loose: { minW: 250, maxW: 920 },
};
export const canvasSizeKind = (id: string): CanvasSizeKind => id.startsWith('footage') ? 'footage'
  : id.startsWith('pool:') ? 'pool' : id.startsWith('zone:') ? 'zone'
  : id.startsWith('joint:') ? 'joint' : id === 'track' ? 'track' : 'loose';
export const clampCanvasWidth = (kind: CanvasSizeKind, width: number) =>
  Math.max(CANVAS_SIZE_LIMITS[kind].minW, Math.min(CANVAS_SIZE_LIMITS[kind].maxW, width));
export const clampCanvasHeight = (kind: CanvasSizeKind, height: number) => {
  const limit = CANVAS_SIZE_LIMITS[kind];
  return Math.max(limit.minH ?? 0, Math.min(limit.maxH ?? Infinity, height));
};
export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
export type MoveBlock = (id: string, e: React.PointerEvent<HTMLElement>) => void;
export type SelectedPiece = BlockToken & { zoneId?: string; jointId?: string };
export const kindIcon = (kind: BlockKind | 'cuts' | 'shots', size = 11) => {
  if (kind === 'tr') return <ArrowLeftRight size={size} className="aeb-kind-icon" />;
  if (kind === 'speed') return <Gauge size={size} className="aeb-kind-icon" />;
  if (kind === 'fx') return <Sparkles size={size} className="aeb-kind-icon" />;
  if (kind === 'pop') return <Clapperboard size={size} className="aeb-kind-icon" />;
  if (kind === 'cuts') return <Scissors size={size} className="aeb-kind-icon" />;
  return <Camera size={size} className="aeb-kind-icon" />;
};
export type StartResize = (id: string, dir: ResizeDir, startWidth: number, e: React.PointerEvent<HTMLElement>) => void;
export function CanvasBlock({
  className, style, dataAttrs, cardRef, selected, dragging, locked,
  onSelect, onContextMenu, onFocusCanvas, children, ports, resize,
}: {
  className: string;
  style: React.CSSProperties;
  dataAttrs?: Record<string, string>;
  cardRef?: React.Ref<HTMLElement>;
  selected?: boolean;
  dragging?: boolean;
  locked?: boolean;
  onSelect?: (additive: boolean) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>) => void;
  onFocusCanvas?: () => void;
  children: React.ReactNode;
  ports?: React.ReactNode;
  resize?: React.ReactNode;
}) {
  return <article ref={cardRef}
    className={`${className} ${selected ? 'selected' : ''} ${locked ? 'locked' : ''} ${dragging ? 'dragging-node' : ''}`}
    style={style}
    {...dataAttrs}
    onPointerDown={(e) => {
      e.stopPropagation();
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable]')) return;
      if (target.closest('.aeb-link-port, .aeb-shot-block, header button, .aeb-card-icon, .aeb-piece button, .aeb-field-toggle')) return;
      if (!(selected && !e.shiftKey)) onSelect?.(e.shiftKey);
      onFocusCanvas?.();
    }}
    onClick={(e) => {
      e.stopPropagation();
      if (!(e.target as HTMLElement).closest('input, textarea, select, button, [contenteditable]')) onFocusCanvas?.();
    }}
    onContextMenu={(e) => {
      if (!onContextMenu) return;
      const title = e.currentTarget.querySelector(':scope > header');
      if (!title?.contains(e.target as Node)) {
        // 內容區只有自己提供複製等操作的 section / piece 才開選單。
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onSelect?.(false);
      onFocusCanvas?.();
      onContextMenu(e);
    }}>
    {ports}
    {children}
    {resize}
  </article>;
}
const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

export function ResizeHandles({ onStart }: { onStart: (dir: ResizeDir, e: React.PointerEvent<HTMLElement>) => void }) {
  return <>{RESIZE_DIRS.map((dir) => <div key={dir} className={`aeb-resize-handle ${dir}`}
    title={$t('拖曳調整大小')} onPointerDown={(e) => onStart(dir, e)} />)}</>;
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function pieceLabel(kind: BlockKind, id: string): string {
  if (id === '*') return $t('隨機');
  if (kind === 'pop') return animDisplayName(id);
  if (kind === 'speed' && SPEED_NAMES[id as SpeedVariant]) return $t(SPEED_NAMES[id as SpeedVariant]);
  const modules = useStore.getState().modules;
  return displayName(modules.find((m) => m.id === id)?.name ?? fxCombo(id)?.name ?? id);
}
