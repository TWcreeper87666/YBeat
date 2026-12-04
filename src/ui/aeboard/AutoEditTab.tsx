import { useEffect } from 'react';
import { X } from 'lucide-react';
import { $t } from '../../i18n';
import { cancelAutoEdit, useAutoEditRun } from '../../engine/autoEditApply';
import { AeBoardPanel } from './AeBoardPanel';

function AutoEditStatus() {
  const run = useAutoEditRun();
  useEffect(() => {
    if (run.running || !run.result?.ok) return;
    const timer = setTimeout(() => useAutoEditRun.setState({ result: null }), 6000);
    return () => clearTimeout(timer);
  }, [run.running, run.result]);
  if (!run.running && !run.result) return null;
  return <div className={`ae-status ${run.running ? 'run' : run.result?.ok ? 'ok' : 'err'}`}>
    <div className="ae-status-line">
      <span className="ae-status-text" title={run.running ? run.label : run.result!.text}>{run.running ? run.label : run.result!.text}</span>
      <button className="ec-icon" title={$t(run.running ? '取消' : '關閉')}
        onClick={run.running ? cancelAutoEdit : () => useAutoEditRun.setState({ result: null })}><X size={12} /></button>
    </div>
    <div className={`ae-progress-bar ${run.running && run.frac === null ? 'busy' : ''}`}>
      <i style={run.running ? (run.frac === null ? undefined : { width: `${Math.round(run.frac * 100)}%` }) : { width: '100%' }} />
    </div>
  </div>;
}

/** 自動剪輯分頁：全畫布編排（包含可移動／縮放的素材與風格卡片） */
export function AutoEditTab() {
  return <div className="ae-tab">
    <div className="ae-tab-board"><AeBoardPanel /></div>
    <AutoEditStatus />
  </div>;
}
