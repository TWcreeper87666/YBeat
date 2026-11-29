import { useState } from 'react';
import { AutoEditPanel } from '../AutoEditPanel';
import { AeBoardPanel } from './AeBoardPanel';

const KEY = 'ybeat-ae-side';
const MIN = 260, MAX = 640;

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
  </div>;
}
