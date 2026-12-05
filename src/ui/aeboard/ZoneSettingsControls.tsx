import React from 'react';
import { $t } from '../../i18n';
import { CommitNumber } from '../DragNumber';
import { Seg } from '../Toggle';
import type { AeZone } from '../../engine/autoEditSettings';
import { num } from './WeightRows';

export function CutsControl({ cuts, change, disabled = false }: {
  cuts: AeZone['cuts']; change: (next: AeZone['cuts']) => void; disabled?: boolean;
}) {
  return <div className="aeb-canvas-control">
    <Seg value={cuts.mode} on={(mode) => change({ ...cuts, mode })}
      opts={[{ v: 'beats', label: $t('每 N 拍') }, { v: 'energy', label: $t('能量') }, { v: 'drum', label: $t('鼓點') }]} />
    {cuts.mode === 'beats' && <CommitNumber variant="text" value={cuts.beats ?? 2} min={1} max={32} step={1} decimals={0}
      disabled={disabled} onCommit={(beats) => change({ ...cuts, beats })} />}
    <label>{$t('變化')} {num(cuts.jitter * 100, (v) => change({ ...cuts, jitter: v / 100 }), 100, disabled)}</label>
  </div>;
}

export function RateControl<K extends 'tr' | 'speed'>({ kind, value, change, disabled = false, children }: {
  kind: K; value: AeZone[K]; change: (next: AeZone[K]) => void; disabled?: boolean; children?: React.ReactNode;
}) {
  return <div className="aeb-canvas-control">
    <label>{$t('頻率')} {num(value.rate * 100, (v) => change({ ...value, rate: v / 100 } as AeZone[K]), 100, disabled)}</label>
    {kind === 'speed' && 'intensity' in value && <label>{$t('強度')} {num(value.intensity * 100,
      (v) => change({ ...value, intensity: v / 100 } as AeZone[K]), 100, disabled)}</label>}
    {children}
  </div>;
}
