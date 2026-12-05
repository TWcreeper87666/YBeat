import { $t } from '../../i18n';
import { useShallow } from 'zustand/react/shallow';
import React from 'react';

import { Lock } from 'lucide-react';

import { useStore } from '../../store';

import { useAutoEdit } from '../../engine/autoEditSettings';

import { currentZones, songSource, zoneBeat } from '../../engine/autoEditApply';
import { blockLocked } from '../../engine/aeBlocks';
import { editBoard, setBoardShotPinned, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { pickBoardShot } from '../../engine/aeSwap';
import { pinBoardShot } from './trackLayout';
import { beatSeconds } from './beatView';
import { openShotFocus } from '../LeadDialog';
import { openMenu } from '../uiStore';

import { useMediaCache } from '../../engine/mediaCache';

import { ShotFrame } from './CanvasMedia';
import { evenSplitItems } from './musicGestures';

import { revealMedia } from '../Dock';

export const ShotTrack = React.memo(function ShotTrack({ seek, onEvenSplit }: { seek: (b: number) => void; onEvenSplit: (b0: number, b1: number, parts: number) => void }) {
  useMediaCache((s) => s.entries);
  const direction = useAutoEdit((s) => s.direction);
  const { board, plan, view, selection, select } = useAeBoardEdit(useShallow((s) => ({ board: s.board, plan: s.plan, view: s.view, selection: s.selection, select: s.select })));
  const source = view && songSource(useStore.getState(), view.song);
  const zones = currentZones().list;
  if (!source || !view || !plan) return null;
  return <div className="aeb-shot-lane" data-ae-row="shots">
    <div className="aeb-shot-track">{plan.shots.map((shot) => {
      const media = view.media.find((m) => m.id === shot.mediaId) ?? useStore.getState().media.find((m) => m.id === shot.mediaId),
        pin = board?.shots.find((s) => Math.abs(s.b0 - shot.b0) < 1e-5);
      const zone = zones.find((z) => shot.b0 >= zoneBeat(z.t0, source.beats, view.song.b) - 1e-5 && shot.b0 < zoneBeat(z.t1, source.beats, view.song.b) - 1e-5);
      const locked = !zone || blockLocked(zone, 'shots', board?.locks);
      const cutsLocked = !zone || !!board?.locks?.includes('cuts') || blockLocked(zone, 'cuts', board?.locks);
      const duration = Math.max(.25, view.song.b - view.song.a);
      return <div key={shot.b0} role="button" tabIndex={0} className={`aeb-shot-block ${pin ? 'pinned' : ''} ${selection?.kind === 'shot' && selection.beats.includes(shot.b0) ? 'selected' : ''}`}
        style={{ left: `${source.time(shot.b0) / duration * 100}%`, width: `${Math.max(0, source.time(shot.b1) - source.time(shot.b0)) / duration * 100}%` }}
        data-b0={shot.b0}
        onClick={(e) => { e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] }); seek(shot.b0); }}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select({ kind: 'shot', beats: [shot.b0] }); seek(shot.b0); } }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] });
          openMenu(e.clientX, e.clientY, [
            { label: $t('換一個'), disabled: locked, action: () => { const pick = pickBoardShot(plan.shots, plan.shots.indexOf(shot), view.media,
              beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0), direction);
              if (pick && board) void editBoard(pinBoardShot(board, shot.b0, pick.mediaId, pick.in)); } },
            { label: $t(pin ? '解除固定' : '固定'), disabled: locked, action: () => { setBoardShotPinned(shot.b0, !pin); } },
            { label: $t('平均切開'), disabled: cutsLocked, submenu: evenSplitItems(shot.b0, shot.b1, onEvenSplit) },
            { label: $t('對焦'), disabled: locked, action: () => openShotFocus({ b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId, start: pin?.in ?? shot.in, focus: pin?.focus }) },
            { label: $t('在素材分頁顯示'), action: () => revealMedia(media && 'srcId' in media && typeof media.srcId === 'string' ? media.srcId : media?.id ?? shot.mediaId) },
          ]); }}>
        <ShotFrame media={media} time={shot.in} />
        {pin && <button type="button" className="aeb-shot-unlock" title={$t('解除固定')} aria-label={$t('解除固定')} disabled={locked}
          onClick={(e) => { e.stopPropagation(); setBoardShotPinned(shot.b0, false); }}>
          <Lock size={20} strokeWidth={2.3} />
        </button>}
      </div>;
    })}</div>
  </div>;
});

