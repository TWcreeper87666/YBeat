/** 片段底部的進度條（主時間軸、自動剪輯的鏡頭共用）：AI 去背、追蹤、預覽代理檔 */
import React, { useEffect, useMemo } from 'react';
import { $t } from '../i18n';
import { useStore, type Clip, type Media } from '../store';
import { matteCoverage, requestMatte, useMatte } from '../engine/matte';
import { useSubjectStatus } from './subjectUi';
import { sourceTime, tracking } from '../engine/follow';
import { faceDone, useFaces } from '../engine/face';
import { boxCoverage, useBoxTracks } from '../engine/boxTrack';
import { useProxy } from '../engine/proxy';

/** 依片段寬度切幾格檢查（每格約 3px，最多 240 格） */
const matteCells = (w: number) => Math.max(1, Math.min(240, Math.round(w / 3)));

/** 片段底部的進度條：cov 每格 1 = 好了；全部好了就不顯示；還沒好的部分是灰色斜紋（計算中會動），失敗時是紅色 */
function CoverageBar({ cov, busy, err, title, cls, color }: { cov: Uint8Array; busy: boolean; err?: string; title: (pct: number) => string; cls?: string; color: string }) {
  let ready = 0;
  for (const v of cov) ready += v;
  if (ready === cov.length) return null;
  // 連續的格子合併成漸層的一段
  const stops: string[] = [];
  const off = err && !busy ? 'var(--err)' : 'transparent';
  for (let k = 0; k < cov.length; ) {
    let j = k;
    while (j < cov.length && cov[j] === cov[k]) j++;
    const c = cov[k] ? color : off;
    stops.push(`${c} ${((k / cov.length) * 100).toFixed(2)}%`, `${c} ${((j / cov.length) * 100).toFixed(2)}%`);
    k = j;
  }
  return (
    <div
      className={`clip-matte ${cls ?? ''} ${busy ? 'busy' : ''}`}
      style={{ backgroundImage: `linear-gradient(to right, ${stops.join(', ')}), var(--cov-wait)` }}
      title={err && !busy ? err : title(Math.round((ready / cov.length) * 100))}
    />
  );
}

/** AI 去背：片段底部顯示哪些地方的遮罩已經好了（跟預覽用同一個查法，所以位置對得上） */
function MatteBar({ clip, media, width }: { clip: Clip; media: Media; width: number }) {
  useMatte((s) => s.ver);
  const job = useMatte((s) => s.jobs[media.id]);
  const err = useMatte((s) => s.errors[media.id]);
  const modules = useStore((s) => s.modules);
  const map = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  // 開了 AI 去背就開始算（不用等播放頭走到這個片段；同樣的範圍不會重複排）
  useEffect(() => requestMatte(clip, media, map), [clip, media, map]);
  return <CoverageBar cov={matteCoverage(clip, media, map, matteCells(width))} busy={!!job} err={err} color="var(--progress-fill)" title={(p) => $t('AI 去背 {0}%', p)} />;
}

/** 追蹤：片段底部顯示哪些地方已經追過（加了錨點時從那裡往後重新長出來）；有 AI 去背的進度條時疊在它上面 */
function SubjectBar({ clip, media, width, stack }: { clip: Clip; media: Media; width: number; stack: boolean }) {
  useFaces((s) => s.ver);
  useBoxTracks((s) => s.ver);
  const st = useSubjectStatus(clip, media);
  const modules = useStore((s) => s.modules);
  const map = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  const s = clip.subject!;
  const n = matteCells(width);
  let cov: Uint8Array;
  if (s.kind === 'box') cov = boxCoverage(clip, media, s.anchors, map, n);
  else {
    cov = new Uint8Array(n);
    for (let k = 0; k < n; k++) cov[k] = faceDone(media, sourceTime(clip, media, ((k + 0.5) / n) * clip.duration, map)) ? 1 : 0;
  }
  return <CoverageBar cov={cov} busy={!!st.job} err={st.err} cls={stack ? 'stack' : ''} color="var(--ov-track)" title={(p) => `${s.kind === 'face' ? $t('臉部追蹤') : $t('追蹤')} ${p}%`} />;
}

/** 預覽代理檔：產生中顯示整條的進度（排隊中 = 全部還沒好） */
function ProxyBar({ media, stack }: { media: Media; stack: number }) {
  const p = useProxy((s) => s.progress[media.id]);
  const queued = useProxy((s) => !!s.queued[media.id]);
  if (p === undefined && !queued) return null;
  const n = 100, cov = new Uint8Array(n);
  cov.fill(1, 0, Math.round((p ?? 0) * n));
  return <CoverageBar cov={cov} busy={p !== undefined} cls={stack ? `stack${stack > 1 ? stack : ''}` : ''} color="var(--accent2)"
    title={(pct) => p === undefined ? $t('等待產生預覽代理檔') : `${$t('產生預覽代理檔')} ${pct}%`} />;
}

export function ClipBars({ clip, media, width }: { clip: Clip; media: Media; width: number }) {
  const matte = !!clip.aiMatte && (media.kind === 'video' || media.kind === 'image');
  const track = tracking(clip);
  return <>
    {matte && <MatteBar clip={clip} media={media} width={width} />}
    {track && <SubjectBar clip={clip} media={media} width={width} stack={matte} />}
    {media.kind === 'video' && <ProxyBar media={media} stack={(matte ? 1 : 0) + (track ? 1 : 0)} />}
  </>;
}
