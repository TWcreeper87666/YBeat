import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { $t } from '../../i18n';
import { cancelAutoEdit, useAutoEditRun } from '../../engine/autoEditApply';
import { AutoEditPanel } from '../AutoEditPanel';
import { AeBoardPanel } from './AeBoardPanel';

const KEY = 'ybeat-ae-side';
const MIN = 260, MAX = 640;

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

/** 自動剪輯分頁：左邊編排的時間軸，右邊自動剪輯的設定（中間可以拖寬窄） */
export function AutoEditTab() {
  const [side, setSide] = useState(() => Math.min(MAX, Math.max(MIN, Number(localStorage.getItem(KEY)) || 380)));
  const sash = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = side;
    let w = w0;
    const move = (ev: PointerEvent) => { w = Math.min(MAX, Math.max(MIN, w0 - (ev.clientX - x0))); setSide(w); };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      localStorage.setItem(KEY, String(Math.round(w)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return <div className="ae-tab">
    <div className="ae-tab-board"><AeBoardPanel /></div>
    <div className="ae-tab-sash" onPointerDown={sash} />
    <div className="ae-tab-side" style={{ width: side }}><AutoEditPanel /></div>
    <AutoEditStatus />
  </div>;
}
