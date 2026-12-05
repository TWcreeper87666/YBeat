import { $t } from '../../i18n';
import { beatModuleId, beatVariantOf } from '../../engine/beatRemap';
import { SPEED_VARIANTS, type SpeedVariant } from '../../engine/speedRamp';
import { AnimPanel } from '../AnimPanel';
import { openPicker } from '../Library';
import { ModuleLibrary } from '../LeftPanel';
import { pieceLabel, type BlockKind } from './canvasShared';

export function openBlockPicker(kind: BlockKind, onPick: (value: string, label: string) => void,
  at: { x: number; y: number } | HTMLElement, exclude: string[] = [], current?: string) {
  const title = $t(({ tr: '轉場', fx: '特效', speed: '變速', pop: '跳出動畫' } as const)[kind]);
  const anchor = at instanceof HTMLElement ? at : null;
  const place = at instanceof HTMLElement ? undefined : at;
  openPicker(anchor, title, (close) => {
    const pick = (id: string) => {
      const value = kind === 'speed' ? beatVariantOf(id) ?? id : id;
      onPick(value, pieceLabel(kind, value));
      close();
    };
    if (kind === 'pop') return <AnimPanel onPick={pick} excludeIds={exclude} />;
    const moduleId = (id: string) => kind === 'speed' && SPEED_VARIANTS.includes(id as SpeedVariant) ? beatModuleId(id as SpeedVariant) : id;
    return <ModuleLibrary kind={kind === 'tr' ? 'transition' : kind === 'fx' ? 'effect' : 'remap'}
      allowCombos={kind === 'fx'} excludeIds={[...exclude.map(moduleId), ...(kind === 'speed' ? ['remap-none'] : [])]}
      current={current && moduleId(current)} onPick={pick} />;
  }, place);
}
