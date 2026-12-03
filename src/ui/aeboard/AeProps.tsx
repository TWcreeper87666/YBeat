import { Dices } from 'lucide-react';
import { $t } from '../../i18n';
import { useAutoEdit } from '../../engine/autoEditSettings';
import { editBoard, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { pickBoardShot } from '../../engine/aeSwap';
import { songSource } from '../../engine/autoEditApply';
import { currentZones, zoneBeat } from '../../engine/autoEditApply';
import { blockLocked } from '../../engine/aeBlocks';
import { useStore } from '../../store';
import { openShotFocus } from '../LeadDialog';
import { revealMedia } from '../Dock';
import { useDock } from '../Dock';
import { findGroup } from '../dockTree';
import { CommitNumber } from '../DragNumber';
import { Seg } from '../Toggle';
import { beatSeconds } from './beatView';
import { pinBoardShot } from './trackLayout';
import { BlockInspector } from './BlockInspector';

useAeBoardEdit.subscribe((s, p) => {
  if (!s.selection || s.selection === p.selection) return;
  const group = findGroup(useDock.getState().layout, (t) => t.tabs.includes('inspector'));
  if (group && !group.tabs.includes('auto')) useDock.getState().activatePanel('inspector', true);
});

export function AeInspector() {
  const { selection, view, board, plan } = useAeBoardEdit();
  const st = useAutoEdit();
  if (!selection || !view || !board || !plan) return <div className="empty">{$t('選取項目以查看屬性')}</div>;
  if (selection.kind === 'cell' || selection.kind === 'column' || selection.kind === 'joint') return <BlockInspector selection={selection} />;
  if (selection.kind !== 'shot') return <div className="empty">{$t('選取項目以查看屬性')}</div>;
  const shot = plan.shots.find((s) => selection.beats.includes(s.b0));
  if (!shot) return <div className="empty">{$t('鏡頭已移除')}</div>;
  const pin = board.shots.find((s) => Math.abs(s.b0 - shot.b0) < 1e-6);
  const source = songSource(useStore.getState(), view.song);
  const zone = source && currentZones().list.find((z) => shot.b0 >= zoneBeat(z.t0, source.beats, view.song.b) - 1e-6 &&
    shot.b0 < zoneBeat(z.t1, source.beats, view.song.b) - 1e-6);
  const locked = !!zone && blockLocked(zone, 'shots', board.locks);
  const media = view.media.find((m) => m.id === (pin?.mediaId ?? shot.mediaId));
  const choose = (id: string, start?: number) => { if (!locked) void editBoard(pinBoardShot(board, shot.b0, id, start)); };
  const row = (label: string, node: React.ReactNode) => <div className="ec-row" key={label}><div className="ec-left ec-plain"><span className="ec-label">{label}</span><div className="ec-node">{node}</div></div></div>;
  const reroll = () => { if (!source) return; const pick = pickBoardShot(plan.shots, plan.shots.indexOf(shot), view.media,
    beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0), st.direction);
    if (pick) choose(pick.mediaId, pick.in); };
  return <div className="ec plain aeb-inspector"><div className="ec-row ec-header"><div className="ec-left"><div className="ec-title">
    <span className="ae-role">{$t('鏡頭')}</span><span className="ec-name">{media?.name ?? shot.mediaId}</span></div></div></div>
    {row($t('模式'), <Seg value={pin ? 'pin' : 'auto'} on={(v) => locked ? undefined : v === 'auto' ? void editBoard({ ...board, shots: board.shots.filter((s) => s.b0 !== shot.b0) }) : choose(shot.mediaId, shot.in)}
      opts={[{ v: 'auto', label: $t('自動') }, { v: 'pin', label: $t('固定') }]} />)}
    {row($t('素材'), <><select className="select" disabled={locked} value={pin?.mediaId ?? shot.mediaId} onChange={(e) => choose(e.target.value)}>
      {view.media.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      <button className="ec-icon" title={$t('在素材分頁顯示')} onClick={() => revealMedia(media?.srcId ?? media?.id ?? shot.mediaId)}>↗</button></>)}
    {media?.kind === 'video' && row($t('影片起點'), <CommitNumber variant="text" value={pin?.in ?? shot.in} min={0} step={.1} decimals={2}
      onCommit={(v) => choose(pin?.mediaId ?? shot.mediaId, v)} />)}
    {media?.kind === 'video' && row($t('變速位移'), <CommitNumber variant="text" value={pin?.speedShift ?? 0} min={-10} max={10} step={.1} decimals={2} suffix="s"
      onCommit={(v) => { if (!locked) void editBoard({ ...board, shots: [...board.shots.filter((s) => s.b0 !== shot.b0),
        { b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId, in: pin?.in ?? shot.in, focus: pin?.focus, speedShift: v }] }); }} />)}
    {row($t('對焦'), <button className="btn" disabled={locked} onClick={() => openShotFocus({ b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId,
      start: pin?.in ?? shot.in, focus: pin?.focus })}>{$t('對焦')}</button>)}
    {row($t('換一個'), <button className="btn" disabled={locked} onClick={reroll}><Dices size={13} />{$t('換一個')}</button>)}
  </div>;
}
