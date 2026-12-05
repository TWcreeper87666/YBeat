import { thumbOf, useMediaCache } from '../engine/mediaCache';
import { useSession } from '../sessionStore';
import { $t, displayName } from '../i18n';
import { useAutoEdit } from '../engine/autoEditSettings';
import { hasNoteEdit, resetAudioNotes } from '../engine/audioPitch';
import { effectById, effectInTake, effectOffset, updateEffectById } from '../engine/itemSource';
import { Layers, AlignCenter, AlignLeft, AlignRight, Bold, BookmarkPlus, CopyCheck, CircleCheck, Italic, Music, Pipette, Play, Plus, TriangleAlert, Pencil, ChevronDown, ChevronRight, ChevronUp, Eye, EyeOff, Sparkles, Trash2, SquareDashedMousePointer, SquareDashed, PenTool, Unlink, Link2, AudioLines, Unlink2, Zap, Crosshair, Scissors, Package } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onScopeKey } from './keyScope';
import { createPortal } from 'react-dom';
import { ClipCutoutEditor } from './CutoutEditor';
import { clipEdit } from '../engine/cutoutEdit';
import { cutPoints, cutTracks, manualHits, newSeed, triggerBeats, triggerOpts, type FxTrigger } from '../engine/trigger';
import { audioInputOf, clipAudioInput, keyOf, uid, usedMediaIds, makeClip, remapFor, type AudioClip, type ClipFx, parseTrSel, type TrScope, type TransitionRef, type TrSide, laneOf, mediaUsable, spansOf, trackIndex, useStore, type AudioDrive, type AudioFrom, type BlendMode, type Clip, type FxItem, type Media, type ModuleKind } from '../store';
import { allTakes } from '../engine/takes';
import { mediaUseCount } from '../engine/itemTypes';
import { fxLevel } from '../engine/tracks';
import type { Module } from '../modules/builtin';
import { CATEGORIES, categoryOf } from '../modules/categories';
import { importFiles, pickFiles, relinkWithPicker, removeMedia, removeMediaEverywhere } from '../engine/media';
import { applyMediaBatch, planMediaBatch } from '../engine/mediaBatch';
import { nextStart } from '../engine/overlap';
import { FONTS, TEXT_PRESETS, DEFAULT_TEXT, MAX_STROKES, WRAP_DEFAULT, defaultShadow, newStroke, renderText, shadowOf, type Shadow, type Stroke, type TextStyle } from '../engine/text';
import { PaintEdit } from './PaintEdit';
import { clipGroupMenu, clipPropMenu, clipTitleMenu, fxParamMenu, fxTitleMenu, trPropMenu, type FxOwner } from './applyAll';
import { copyTransition, hasTransitionClipboard, pasteTransition } from './trSelect';
import { DEFAULT_MASK, type Mask } from '../engine/mask';
import { CLIP_MASK_ID } from '../modules/extra';
import { mediaBeats, useBeatVersion } from '../engine/beats';
import { AUDIO_EFFECTS, AUDIO_FX_TYPES, scaleAudioFx } from '../engine/audioEffects';
import { shapeName } from '../engine/maskShapes';
import { evalKeys, scaleKeyMap, sortKeys, type AnimProp, type Bez, type Keyframe } from '../engine/keyframes';
import { isNumeric, canFollow, isHitFx, paramAt, parseDuration, parseParams, parsePointCh, resolveParams, type ParamDef, type ParamValue, type ParamValues } from '../engine/params';
import { CurveEdit } from './CurveEdit';
import { updateText } from '../engine/textAnchor';
import { computeFrame, transitionWindow, sortClips, makeCtx } from '../engine/renderer';
import { DEFAULT_TRANSFORM, FITS, clipTransformAt, setPropsAt, type Fit } from '../engine/transform';
import { plainSpeed } from '../engine/remap';
import { BUILTIN_COMBOS } from '../modules/combos';
import { COMBO_PREFIX, fxCombo, stillDur, usePrefs, type FxCombo, type UserTextStyle } from '../prefs';
import { useFavList, useFavorites } from './favorites';
import { applyToAllCaptions, type CaptionPart } from '../engine/subtitles';
import { tc } from '../engine/rulerTicks';
import { CURVE_ID, curveCode, defaultCurveKeys, keysToCurve } from '../engine/remapCurve';
import { SPEED_NAMES } from '../engine/speedRamp';
import { alignBeatRemap, bakeBeatRemap, beatModuleId, beatRemapAligned } from '../engine/beatRemap';

/** 混合模式選單（函式：語言在載入時決定） */
export const BLENDS = (): Record<BlendMode, string> => ({
  normal: $t('一般'),
  add: $t('加亮（相加）'),
  screen: $t('濾色'),
  multiply: $t('色彩增值（相乘）'),
  subtract: $t('相減'),
  lighten: $t('變亮'),
});
import { drawThumbFrame, THUMB_H, THUMB_W, thumbLoop, useModuleThumb } from '../engine/thumbs';
import { startLibraryDrag } from './dnd';
import { useProxy } from '../engine/proxy';
import { itemName } from './names';
import { ensureMatte, matteCoverage, matteFrames, useMatte } from '../engine/matte';
import { cfxMaskKey, useMaskEdit } from './MaskEditor';
import { closeSource, openSource, useSource } from './SourcePanel';
import { useDock } from './Dock';
import { aspectOf, formatBitrate, formatBytes, formatFps, probeMedia, type MediaProbe } from '../engine/mediaInfo';
import { confirmDialog, openMenu, promptDialog, revealSelection, stopPreviewFx, toast, useColorPick, useLayout, useLibFocus, usePreviewFx, type MenuItem } from './uiStore';
import { AnimInspector } from './AnimPanel';
import { DragNumber } from './DragNumber';
import { ModuleCode } from './ModuleCode';
import { newModule, openModuleEditor } from './CodePanel';
import { TabRecButton } from './TabRecord';
import { FavButton, LibFilter, LibToolbar, byFavOrder, favSortOpts, match, onBlank, openPicker } from './Library';
import { MaskLibrary, ShapeThumb, addClipMask, ensureClipBaseMask, setMaskShape } from './MaskPanel';
import { openShapeDrawer } from './ShapeDrawer';
import { followMenu, followReset } from './followUi';
import { fitOf, followOf, tracking, type Follow, type FollowMap, type Subject } from '../engine/follow';
import { startBoxPick, stopBoxPick, useBoxPick, useSubjectStatus } from './subjectUi';
import { EffectControls, curveChannel, focusSection, cfxCh, clipChannels, clipHost, fxChannels, fxHost, maskChannels, registerHostKind, updateStackFx, type Channel, type Host, type Section } from './EffectControls';
import { Check, Seg, SegToggles, Switch } from './Toggle';
import { hasFrom } from '../engine/audioReact';
import { followsPictureTiming, getAudioBuffer, twoChannelOut } from '../engine/audio';
import { closeEditorWindow, openEditorWindow, useClipAudioEdit } from './EditorWindow';

// ───────────────────────── 素材 ─────────────────────────

const KIND_LABEL = { video: $t('影片'), image: $t('圖片'), audio: $t('音訊') } as const;

export function MediaPanel() {
  useMediaCache((s) => s.urls);
  const cacheLoaded = useMediaCache((s) => s.loaded);
  const panelRef = useRef<HTMLDivElement>(null);
  const media = useStore((s) => s.media);
  const clips = useStore((s) => s.clips);
  const audios = useStore((s) => s.audios);
  const view = useLayout((s) => s.libView.media ?? 'grid');
  // 分類籤收起來 = 全部
  const filter = useLayout((s) => (s.libFilterOpen.media ? s.mediaFilter : 'all'));
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'added' | 'name' | 'type'>('added');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [anchorId, setAnchorId] = useState<string | null>(null);

  // 色板與背景截取圖不顯示在這裡
  const library = useMemo(() => media.filter((m) => !m.color && !m.hidden), [media]);
  const anims = useStore((s) => s.anims);
  const uses = (id: string) => mediaUseCount({ clips, audios, anims }, id)
    + allTakes().reduce((n, t) => n + mediaUseCount(t, id), 0);
  const list = useMemo(() => {
    const l = library.filter((m) => (filter === 'all' || m.kind === filter) && match(m.name, q));
    if (sort === 'name') l.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'type') l.sort((a, b) => a.kind.localeCompare(b.kind));
    return l;
  }, [library, filter, q, sort]);
  useEffect(() => {
    const visible = new Set(list.map((m) => m.id));
    setSelectedIds((ids) => ids.filter((id) => visible.has(id)));
    if (anchorId && !visible.has(anchorId)) setAnchorId(null);
  }, [list, anchorId]);
  // 別的面板要求選中某個素材（例如自動剪輯的片段清單）：清掉搜尋 / 分類，選中並捲到它
  const focus = useLibFocus();
  useEffect(() => {
    const ids = (focus.ids ?? (focus.id ? [focus.id] : [])).filter((id) => library.some((m) => m.id === id));
    if (!ids.length) return;
    setQ('');
    if (useLayout.getState().mediaFilter !== 'all') useLayout.getState().set({ mediaFilter: 'all' });
    setSelectedIds(ids);
    setAnchorId(ids[0]);
    requestAnimationFrame(() => panelRef.current?.querySelector(`[data-media-id="${ids[0]}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [focus.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = new Set(selectedIds);
  const picked = selectedIds.map((id) => list.find((m) => m.id === id)).filter((m): m is Media => !!m);
  const missing = library.filter((m) => m.missing).length;
  const previewing = useSource((s) => (s.open ? s.mediaId : null));
  const proxyProg = useProxy((s) => s.progress);
  const proxyQueued = useProxy((s) => s.queued);

  const selectMedia = (e: React.MouseEvent, m: Media) => {
    panelRef.current?.focus();
    if (e.shiftKey) {
      const from = list.findIndex((x) => x.id === anchorId);
      const to = list.findIndex((x) => x.id === m.id);
      const range = from < 0 ? [m.id] : list.slice(Math.min(from, to), Math.max(from, to) + 1).map((x) => x.id);
      setSelectedIds(e.ctrlKey || e.metaKey ? [...new Set([...selectedIds, ...range])] : range);
      return;
    }
    setAnchorId(m.id);
    if (e.ctrlKey || e.metaKey) { setSelectedIds((ids) => ids.includes(m.id) ? ids.filter((id) => id !== m.id) : [...ids, m.id]); return; }
    setSelectedIds([m.id]);
    if (m.missing) relinkWithPicker(m.id);
    else openSource(m.id);
  };

  /** 在時間軸上選取用到這些素材的片段，播放頭移到最前面那個、畫面捲過去 */
  const selectUses = (items: Media[]) => {
    const ids = new Set(items.map((m) => m.id));
    const st = useStore.getState();
    const found = [
      ...st.clips.filter((c) => ids.has(c.mediaId)).map((c) => ({ type: 'clip' as const, it: c as { id: string; start: number; duration: number } })),
      ...st.audios.filter((a) => ids.has(a.mediaId)).map((a) => ({ type: 'audio' as const, it: a as { id: string; start: number; duration: number } })),
    ].sort((a, b) => a.it.start - b.it.start);
    if (!found.length) return;
    st.selectKeys(found.map((x) => keyOf(x.type, x.it.id)));
    const first = found[0];
    useSession.setState({ selection: { type: first.type, id: first.it.id } });
    if (useSession.getState().time < first.it.start || useSession.getState().time >= first.it.start + first.it.duration) useSession.getState().setTime(first.it.start);
    revealSelection();
  };

  const insertPicked = (items: Media[]) => {
    const plan = planMediaBatch(items.map((m) => m.id), useSession.getState().time);
    const count = plan ? applyMediaBatch(plan) : 0;
    if (count) { revealSelection(); toast($t('已插入 {0} 個素材', count)); }
  };

  const removePicked = async (items: Media[], everywhere = false) => {
    if (!items.length) return;
    if ((items.length > 1 || everywhere) && !await confirmDialog({
      title: everywhere ? $t('連時間軸一起移除 {0} 個素材？', items.length) : $t('移除 {0} 個素材？', items.length),
      message: everywhere ? $t('這些素材在時間軸上的所有片段也會移除。') : $t('使用中的片段會標記為遺失素材。'),
      ok: $t('移除'), danger: true,
    })) return;
    if (everywhere) {
      if (!removeMediaEverywhere(items.map((m) => m.id))) return void toast($t('鎖定軌道上的片段無法移除'), 'error');
    } else for (const m of items) removeMedia(m.id, true);
    setSelectedIds([]);
    setAnchorId(null);
    if (items.some((m) => m.id === previewing)) closeSource();
    toast($t('已移除 {0} 個素材', items.length));
  };

  // Delete / Backspace：移除選取的素材（最後點的是素材庫就算，焦點跑掉也一樣，見 keyScope）
  const removeRef = useRef<() => boolean>(() => false);
  removeRef.current = () => { if (!picked.length) return false; void removePicked(picked); return true; };
  useEffect(() => onScopeKey('media', (e) => {
    if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (!removeRef.current()) return false;
    e.preventDefault();
    return true;
  }), []);

  /** 另存素材檔案：支援的瀏覽器跳出「另存新檔」選位置，其他的直接下載 */
  const saveMediaFile = async (m: Media) => {
    try {
      const blob = await (await fetch(m.url)).blob();
      const w = window as Window & { showSaveFilePicker?: (o: { suggestedName: string }) => Promise<FileSystemFileHandle> };
      if (w.showSaveFilePicker) {
        let h: FileSystemFileHandle;
        try { h = await w.showSaveFilePicker({ suggestedName: m.name }); } catch { return; } // 按了取消
        const out = await h.createWritable();
        await out.write(blob);
        await out.close();
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = m.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      toast($t('已另存「{0}」', m.name));
    } catch {
      toast($t('無法另存這個檔案'), 'error');
    }
  };

  const itemMenu = (e: React.MouseEvent, m: Media) => {
    e.preventDefault();
    e.stopPropagation();
    panelRef.current?.focus();
    const items = selected.has(m.id) ? picked : [m];
    if (!selected.has(m.id)) { setSelectedIds([m.id]); setAnchorId(m.id); }
    const n = uses(m.id);
    const inTimeline = items.some((item) => uses(item.id) > 0);
    const useCount = items.reduce((k, item) => k + uses(item.id), 0);
    openMenu(e.clientX, e.clientY, [
      { label: useCount ? $t('在時間軸上選取（{0}）', useCount) : $t('時間軸上沒有使用'), action: useCount ? () => selectUses(items) : undefined },
      { separator: true },
      { label: items.length > 1 ? $t('插入選取的 {0} 個素材', items.length) : $t('插入到播放頭'), action: items.some(mediaUsable) ? () => insertPicked(items) : undefined },
      { label: m.missing ? $t('重新連結檔案…') : $t('替換檔案…'), action: items.length === 1 ? () => relinkWithPicker(m.id) : undefined },
      { label: $t('素材資訊'), action: items.length === 1 && !m.missing ? () => { openSource(m.id); useDock.getState().activatePanel('inspector'); } : undefined },
      { label: $t('另存檔案…'), action: items.length === 1 && !m.missing && !m.color ? () => void saveMediaFile(m) : undefined },
      { separator: true },
      { label: items.length > 1 ? $t('移除選取的 {0} 個素材', items.length) : n ? $t('從素材庫移除（{0} 個片段使用中）', n) : $t('從素材庫移除'), action: () => removePicked(items), danger: true },
      { label: $t('從素材庫與時間軸移除'), action: inTimeline ? () => removePicked(items, true) : undefined, danger: true },
    ]);
  };

  const bgMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const L = useLayout.getState();
    const used = usedMediaIds(useStore.getState(), allTakes());
    const unused = library.filter((m) => !used.has(m.id));
    const items: MenuItem[] = [
      { label: $t('匯入媒體…'), shortcut: 'Ctrl+O', action: async () => importFiles(await pickFiles()) },
      { separator: true },
      { label: $t('清單檢視'), checked: view === 'list', action: () => L.set({ libView: { ...L.libView, media: 'list' } }) },
      { label: $t('格狀檢視'), checked: view === 'grid', action: () => L.set({ libView: { ...L.libView, media: 'grid' } }) },
      { separator: true },
      { label: $t('依加入順序'), checked: sort === 'added', action: () => setSort('added') },
      { label: $t('依名稱排序'), checked: sort === 'name', action: () => setSort('name') },
      { label: $t('依類型排序'), checked: sort === 'type', action: () => setSort('type') },
      { separator: true },
      { label: $t('移除未使用的素材（{0}）', unused.length), danger: true, action: unused.length ? () => unused.forEach((m) => removeMedia(m.id)) : undefined },
    ];
    openMenu(e.clientX, e.clientY, items);
  };

  return (
    <div ref={panelRef} className="lib media-panel" tabIndex={0} data-key-scope="media" onContextMenu={bgMenu}>
      <LibToolbar id="media" query={q} setQuery={setQ} filter={{ active: filter !== 'all', reset: () => useLayout.getState().set({ mediaFilter: 'all' }) }}>
        <button className="lib-add" title={$t('匯入媒體 (Ctrl+O)')} onClick={async () => importFiles(await pickFiles())}><Plus size={15} /></button>
        <TabRecButton />
      </LibToolbar>
      <LibFilter
        id="media"
        cats={[
          ...(['all', 'video', 'image', 'audio'] as const).map((f) => ({ id: f, label: f === 'all' ? $t('全部') : KIND_LABEL[f], count: f === 'all' ? library.length : library.filter((m) => m.kind === f).length })),
        ]}
        cur={filter}
        set={(f) => useLayout.getState().set({ mediaFilter: f as typeof filter })}
      />
      <div className="lib-body" onClick={onBlank(() => { closeSource(); setSelectedIds([]); setAnchorId(null); })} onDoubleClick={onBlank(async () => importFiles(await pickFiles()))}>
        {missing > 0 && <div className="warn"><TriangleAlert size={13} /> {missing}{' '}{$t('個素材遺失')}</div>}
        {library.length === 0 && <p className="muted small center">{$t('還沒有素材')}<br />{$t('雙擊匯入')}</p>}
        {library.length > 0 && list.length === 0 && <p className="muted small center">{$t('沒有符合的素材')}</p>}
        <div className={view === 'grid' ? 'lib-grid' : 'lib-list'}>
          {list.map((m) => (
            <div
              key={m.id}
              data-media-id={m.id}
              className={`lib-item ${m.missing ? 'missing' : ''} ${previewing === m.id ? 'previewing' : ''} ${selected.has(m.id) ? 'selected' : ''}`}
              onPointerDown={(e) => {
                if (e.ctrlKey || e.metaKey || e.shiftKey || !mediaUsable(m)) return;
                const batch = selected.has(m.id) && picked.length > 1 ? picked.filter(mediaUsable) : [];
                if (batch.length > 1) startLibraryDrag(e, { kind: 'mediaBatch', ids: batch.map((x) => x.id) }, $t('{0} 個素材', batch.length), m.kind === 'audio' ? undefined : thumbOf(m));
                else startLibraryDrag(e, { kind: 'media', id: m.id }, m.name, m.kind === 'audio' ? undefined : thumbOf(m));
              }}
              onClick={(e) => selectMedia(e, m)}
              onContextMenu={(e) => itemMenu(e, m)}
              title={m.missing ? $t('{0}（遺失，點擊重新連結）', m.name) : m.name}
            >
              <div className={`lib-thumb ${m.kind}`} style={thumbOf(m) ? { backgroundImage: `url(${thumbOf(m)})` } : undefined}>
                {m.kind === 'video' && !cacheLoaded[m.id] && <span className="cache-loading">{$t('讀取中…')}</span>}
                {m.kind === 'audio' && <span className="note"><Music size={18} /></span>}
                {m.missing && <span className="miss"><TriangleAlert size={11} /> {$t('遺失')}</span>}
                {view === 'grid' && m.kind !== 'image' && <span className="dur">{m.duration.toFixed(1)}s</span>}
                {uses(m.id) > 0 && view === 'grid' && <span className="used" title={$t('已在時間軸上使用')}><CircleCheck size={11} /></span>}
                {proxyProg[m.id] !== undefined ? (
                  <span className="proxy-bar" title={$t('產生預覽代理檔')}><i style={{ width: `${Math.round(proxyProg[m.id] * 100)}%` }} /></span>
                ) : proxyQueued[m.id] && <span className="proxy-bar" title={$t('等待產生預覽代理檔')} />}
              </div>
              <div className="lib-meta">
                <div className="lib-name">{previewing === m.id && <Play size={10} fill="currentColor" />} {m.name}</div>
                {view === 'list' && (
                  <div className="lib-sub">{KIND_LABEL[m.kind]}{m.kind !== 'image' ? ` · ${m.duration.toFixed(1)}s` : ` · ${m.width}×${m.height}`}{uses(m.id) ? $t(' · 使用 {0} 次', uses(m.id)) : ''}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── 文字 / 字幕 ─────────────────────────

function TextThumb({ style }: { style: TextStyle }) {
  const url = useMemo(() => renderText(style).toDataURL(), [style]);
  return <div className="lib-thumb text-thumb" style={{ backgroundImage: `url(${url})` }} />;
}

export function TextPanel() {
  const view = useLayout((s) => s.libView.text ?? 'grid');
  const userStyles = usePrefs((s) => s.textStyles);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<'all' | 'preset' | 'user'>('all');
  const styles = useMemo(() => TEXT_PRESETS.map((p) => ({ ...DEFAULT_TEXT, ...p.style })), []);
  const add = (id: string) => {
    const s = useStore.getState();
    s.addText(id, useSession.getState().time, s.trackForInsert('video', useSession.getState().time, stillDur()));
    revealSelection();
  };
  const items = [
    ...(cat !== 'user' ? TEXT_PRESETS.map((p, i) => ({ id: p.id, name: p.name, style: styles[i], user: undefined as UserTextStyle | undefined })) : []),
    ...(cat !== 'preset' ? userStyles.map((u) => ({ id: u.id, name: u.name, style: { ...DEFAULT_TEXT, ...u.style }, user: u })) : []),
  ].filter((x) => match(x.name, q));
  const itemMenu = (e: React.MouseEvent, u?: UserTextStyle) => {
    e.preventDefault();
    if (!u) return;
    const P = usePrefs.getState();
    openMenu(e.clientX, e.clientY, [
      {
        label: $t('重新命名…'),
        action: async () => {
          const n = await promptDialog({ title: $t('重新命名樣式'), value: u.name });
          if (n?.trim()) P.set({ textStyles: usePrefs.getState().textStyles.map((x) => (x.id === u.id ? { ...x, name: n.trim() } : x)) });
        },
      },
      { label: $t('刪除樣式'), danger: true, action: () => P.set({ textStyles: usePrefs.getState().textStyles.filter((x) => x.id !== u.id) }) },
    ]);
  };
  const empty = cat === 'user' && !userStyles.length ? $t('還沒有我的樣式') : $t('沒有符合的樣式');
  const previewing = usePreviewFx((s) => s.text?.preset);
  const togglePreview = (id: string, name: string) => {
    useSession.getState().setPlaying(false);
    usePreviewFx.setState({ fx: null, anim: null, text: previewing === id ? null : { preset: id, name, t0: performance.now() } });
  };
  return (
    <div className="lib" onContextMenu={(e) => e.preventDefault()}>
      <LibToolbar id="text" query={q} setQuery={setQ} filter={{ active: cat !== 'all', reset: () => setCat('all') }}>
        <button className="lib-add" title={$t('在播放頭加入文字')} onClick={() => add('title')}><Plus size={15} /></button>
      </LibToolbar>
      <LibFilter
        id="text"
        cats={[
          { id: 'all', label: $t('全部') },
          { id: 'preset', label: $t('預設'), count: TEXT_PRESETS.length },
          { id: 'user', label: $t('我的樣式'), count: userStyles.length },
        ]}
        cur={cat}
        set={(v) => setCat(v as typeof cat)}
      />
      <div className="lib-body" onClick={onBlank(stopPreviewFx)} onDoubleClick={onBlank(() => add('title'))}>
        {!items.length && <p className="muted small center">{empty}</p>}
        <div className={view === 'grid' ? 'lib-grid mods' : 'lib-list'}>
          {items.map((it) => (
            <div
              key={it.id}
              className={`lib-item mod mk-text ${previewing === it.id ? 'previewing' : ''}`}
              onPointerDown={(e) => startLibraryDrag(e, { kind: 'text', preset: it.id }, it.name)}
              onClick={() => togglePreview(it.id, it.name)}
              onContextMenu={(e) => itemMenu(e, it.user)}
              title={it.name}
            >
              <TextThumb style={it.style} />
              <div className="lib-meta">
                <div className="lib-name">{previewing === it.id && <Play size={10} fill="currentColor" />} {it.name}</div>
                {view === 'list' && it.user && <div className="lib-sub">{$t('我的樣式')}</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 把這個文字片段的樣式、位置、轉場、片段特效存成「我的樣式」 */
async function saveTextStyle(clipId: string) {
  const c = useStore.getState().clips.find((x) => x.id === clipId);
  if (!c?.text) return;
  const sample = c.text.text.split('\n')[0].trim().slice(0, 12) || $t('文字');
  const name = await promptDialog({ title: $t('存成我的樣式'), value: sample });
  if (!name?.trim()) return;
  const style: UserTextStyle = {
    id: `user:${uid()}`,
    name: name.trim(),
    style: { ...c.text, text: sample },
    transform: { ...c.transform },
    transitionIn: c.transitionIn ? structuredClone(c.transitionIn) : null,
    transitionOut: c.transitionOut ? structuredClone(c.transitionOut) : null,
    effects: structuredClone(c.effects ?? []),
  };
  const P = usePrefs.getState();
  P.set({ textStyles: [...P.textStyles, style] });
  toast($t('已存成我的樣式'));
}

function captionApplyMenu(e: React.MouseEvent, clipId: string) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const run = (parts: CaptionPart[]) => {
    const n = applyToAllCaptions(clipId, parts);
    toast(n ? $t('已套用到 {0} 段字幕', n) : $t('沒有其他字幕'), n ? undefined : 'error');
  };
  openMenu(r.left, r.bottom, [
    { label: $t('套用樣式到全部字幕'), action: () => run(['style']) },
    { label: $t('套用位置到全部字幕'), action: () => run(['position']) },
    { label: $t('套用轉場到全部字幕'), action: () => run(['transition']) },
    { label: $t('套用片段特效到全部字幕'), action: () => run(['effects']) },
    { separator: true },
    { label: $t('全部套用到所有字幕'), action: () => run(['style', 'position', 'transition', 'effects']) },
  ]);
}

// ───────────────────────── 轉場 / 特效 / 變速 ─────────────────────────

/** 滑過卡片：特效 / 轉場用示範畫面即時播（停一下再重播）；變速曲線上有一條跑過去的播放頭 */
function HoverPlay({ m }: { m: Module }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv || m.kind === 'remap') return;
    const dur = Math.max(0.05, thumbLoop(m));
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const el = ((now - t0) / 1000) % (dur + 0.5);
      if (!drawThumbFrame(m, Math.min(1, el / dur), cv)) return;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [m]);
  return m.kind === 'remap' ? <span className="thumb-sweep" /> : <canvas ref={ref} className="thumb-live" width={THUMB_W} height={THUMB_H} />;
}

function ModuleThumb({ m }: { m: Module }) {
  // 捲到看得到才算縮圖（分頁一打開不要整排一起算）
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || seen || typeof IntersectionObserver === 'undefined') { if (!seen) setSeen(true); return; }
    const io = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const url = useModuleThumb(m, seen);
  const [hover, setHover] = useState(false);
  return (
    <div ref={box} className="lib-thumb mod" style={url ? { backgroundImage: `url(${url})` } : undefined}
      onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      {hover && url && <HoverPlay m={m} />}
      {!url && <span className="loading" />}
      {isHitFx(m) && <span className="fx-short" title={$t('衝擊特效')}><Zap size={10} fill="currentColor" /></span>}
      {canFollow(m) && <span className="fx-face" title={$t('跟隨目標')}><Crosshair size={10} /></span>}
    </div>
  );
}

export function ModulePanel({ kind }: { kind: ModuleKind }) {
  return <ModuleLibrary kind={kind} />;
}

/**
 * 模組庫（轉場 / 特效 / 變速）。分頁與屬性面板的挑選視窗共用：
 * 有 onPick = 挑選模式（點一下就選、不試看、不能拖）
 */
export function ModuleLibrary({ kind, onPick, current, allowCombos = false, excludeIds }: { kind: ModuleKind; onPick?: (id: string) => void; current?: string; allowCombos?: boolean; excludeIds?: string[] }) {
  const all = useStore((s) => s.modules);
  const previewing = usePreviewFx((s) => s.fx?.moduleId);
  const view = useLayout((s) => s.libView[kind] ?? 'grid');
  const favorites = useFavList(kind);
  const cat = useLayout((s) => (s.libFilterOpen[kind] ? s.modCat[kind] ?? 'all' : 'all'));
  const [q, setQ] = useState('');

  const favSet = new Set(favorites);
  const excluded = new Set(['remap-beat', ...(excludeIds ?? [])]);
  const ofKind = all.filter((m) => m.kind === kind && !excluded.has(m.id));
  const inCat = (m: Module, c: string) =>
    c === 'all' || (c === 'project' ? !!m.embedded : c === 'custom' ? !m.embedded && !m.builtin : c === 'fav' ? favSet.has(m.id) : c === 'hit' ? isHitFx(m) : c === 'hold' ? !isHitFx(m) : c === 'face' ? canFollow(m) : categoryOf(m) === c);
  const filtered = ofKind.filter((m) => match(m.name, q) && inCat(m, cat));
  const modules = cat === 'fav' ? byFavOrder(filtered, (m) => m.id, favorites) : filtered;
  // 組合：我的組合 + 內建（只有特效分頁；挑選視窗不顯示）
  const myCombos = usePrefs((s) => s.fxCombos);
  const combos = kind === 'effect' && (!onPick || allowCombos) ? [...myCombos, ...BUILTIN_COMBOS] : [];
  const comboMain = (c: FxCombo) => all.find((x) => x.id === c.fx.moduleId);
  const comboInCat = (c: FxCombo, k: string) => {
    if (k === 'all' || k === 'combo') return true;
    if (k !== 'hit' && k !== 'hold') return false;
    const m = comboMain(c);
    return !!m && isHitFx(m) === (k === 'hit');
  };
  const comboList = combos.filter((c) => !excluded.has(c.id) && comboInCat(c, cat) && match(displayName(c.name), q));
  const comboCard = (c: FxCombo) => {
    const m = comboMain(c);
    const name = displayName(c.name);
    return (
      <div
        key={c.id}
        className={`lib-item mod mk-effect combo ${previewing === c.id ? 'previewing' : ''}`}
        onPointerDown={(e) => startLibraryDrag(e, { kind: 'module', id: c.id, moduleKind: 'effect' }, name)}
        onClick={(e) => (onPick ? onPick(c.id) : togglePreview(c.id, e.altKey))}
        onContextMenu={(e) => (onPick ? e.preventDefault() : comboMenu(e, c))}
      >
        {m ? <ModuleThumb m={m} /> : <div className="lib-thumb mod" />}
        {!!c.fx.stack?.length && <span className="combo-count" title={$t('另外疊加 {0} 個特效', c.fx.stack.length)}>+{c.fx.stack.length}</span>}
        <div className="lib-meta">
          <div className="lib-name" title={name}>{previewing === c.id && <Play size={10} fill="currentColor" />} {name}</div>
          {view === 'list' && <div className="lib-sub">{c.builtin ? $t('組合') : $t('我的組合')}</div>}
        </div>
      </div>
    );
  };
  // 我的最愛：拖曳調整順序（挑選視窗、搜尋中不行）
  const gridRef = useRef<HTMLDivElement>(null);
  const sortable = cat === 'fav' && !q.trim() && !onPick;
  const sortOpts = (id: string) => (sortable ? favSortOpts(gridRef.current, id, modules.map((m) => m.id), kind) : undefined);
  const setCat = (c: string) => useLayout.getState().set({ modCat: { ...useLayout.getState().modCat, [kind]: c } });
  const focus = useLibFocus();
  useEffect(() => {
    if (!focus.id || !ofKind.some((m) => m.id === focus.id)) return;
    setQ('');
    if (cat !== 'all') setCat('all');
    requestAnimationFrame(() => gridRef.current?.querySelector(`[data-module-id="${CSS.escape(focus.id!)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [focus.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleFav = (id: string) => useFavorites.getState().toggle(kind, id);
  const cats = [
    { id: 'all', label: $t('全部') },
    { id: 'fav', label: $t('我的最愛') },
    ...(combos.length ? [{ id: 'combo', label: $t('組合') }] : []),
    ...(kind === 'effect' ? [{ id: 'hit', label: $t('衝擊'), icon: <Zap size={11} fill="currentColor" /> }, { id: 'hold', label: $t('持續') }] : []),
    ...(kind === 'effect' || kind === 'transition' ? [{ id: 'face', label: $t('追蹤'), icon: <Crosshair size={11} /> }] : []),
    ...CATEGORIES[kind],
    { id: 'project', label: $t('專案') },
    { id: 'custom', label: $t('自訂') },
  ].filter((c) => c.id === 'all' || c.id === 'fav' || c.id === 'combo' || ofKind.some((m) => inCat(m, c.id)));

  const apply = (id: string) => {
    const s = useStore.getState();
    stopPreviewFx();
    if (kind === 'effect') {
      const m = s.modules.find((x) => x.id === id);
      const dur = fxCombo(id)?.fx.duration ?? (m ? parseDuration(m.code, 0.5) : 0.5);
      s.addEffect(id, useSession.getState().time, s.trackForInsert('fx', useSession.getState().time, dur));
      return revealSelection();
    }
    let clipId = useSession.getState().selection?.type === 'clip' ? useSession.getState().selection!.id : useSession.getState().selection?.type === 'transition' ? parseTrSel(useSession.getState().selection!.id).clipId : null;
    if (!clipId) {
      const ctx = makeCtx(s);
      for (let i = ctx.videoTracks.length - 1; i >= 0 && !clipId; i--) {
        const fr = computeFrame(ctx.videoTracks[i], useSession.getState().time);
        clipId = fr.kind === 'clip' ? fr.clip.id : fr.kind === 'transition' ? (fr.B ?? fr.A)!.id : null;
      }
    }
    if (!clipId) return;
    if (kind === 'transition') s.setTransition(clipId, id);
    else s.setRemap(clipId, id);
  };

  /** timeline：用時間軸畫面試看（預設用示範的 A / B 畫面）；再點一次同一個（同一種方式）：特效 / 轉場 = 從頭再播、變速 = 停止 */
  const togglePreview = (id: string, timeline = false) => {
    useSession.getState().setPlaying(false);
    const cur = usePreviewFx.getState().fx;
    const same = kind === 'remap' && cur?.moduleId === id && !!cur.timeline === timeline;
    usePreviewFx.setState({ fx: same ? null : { moduleId: id, t0: performance.now(), ...(timeline ? { timeline } : {}) }, text: null, anim: null });
  };

  const itemMenu = (e: React.MouseEvent, m: Module) => {
    e.preventDefault();
    e.stopPropagation();
    const S = useStore.getState();
    // 套用相關的放進「套用」子選單（變速只有一種，直接放）
    const applyItems: MenuItem[] = (() => {
      if (kind === 'remap') return [{ label: $t('套用到選取的片段'), action: () => apply(m.id) }];
      if (kind === 'effect') {
        const st = useStore.getState();
        const ids = useSession.getState().selected.filter((k) => k.startsWith('clip:')).map((k) => k.slice(5));
        if (!ids.length && useSession.getState().selection?.type === 'clip') ids.push(useSession.getState().selection!.id);
        return [
          { label: $t('在播放頭加入'), action: () => apply(m.id) },
          { label: $t('選取片段的片段特效'), action: ids.length ? () => ids.forEach((cid) => useStore.getState().addClipFx(cid, m.id)) : undefined },
        ];
      }
      const st = useStore.getState();
      const track = Math.max(0, useSession.getState().activeTrack?.kind === 'video' ? trackIndex(st.tracks, 'video', useSession.getState().activeTrack!.id) : useSession.getState().selection?.type === 'clip' ? trackIndex(st.tracks, 'video', st.clips.find((c) => c.id === useSession.getState().selection!.id)?.trackId ?? '') : st.tracks.video.length - 1);
      const go = (scope: TrScope) => toast($t('已套用到 {0} 個位置', useStore.getState().applyTransitions(track, scope, { moduleId: m.id })));
      const name = $t('影片 {0}', track + 1);
      return [
        { label: $t('選取的片段'), action: () => apply(m.id) },
        { separator: true },
        { label: $t('「{0}」的所有剪接點', name), action: () => go('cuts') },
        { label: $t('「{0}」所有片段的開頭', name), action: () => go('heads') },
        { label: $t('「{0}」所有片段的結尾', name), action: () => go('tails') },
        { label: $t('「{0}」全部', name), action: () => go('all') },
      ];
    })();
    openMenu(e.clientX, e.clientY, [
      { label: favSet.has(m.id) ? $t('從我的最愛移除') : $t('加入我的最愛'), action: () => toggleFav(m.id) },
      { separator: true },
      ...(applyItems.length > 1 ? [{ label: $t('套用'), submenu: applyItems }] : applyItems),
      ...(kind !== 'remap' ? [{ label: $t('用時間軸畫面試看'), shortcut: $t('Alt+點擊'), action: () => togglePreview(m.id, true) }] : []),
      // 內建模組不能直接改：複製成自訂模組再編輯
      ...(m.builtin ? [] : [{ label: $t('編輯程式碼'), action: () => { stopPreviewFx(); openModuleEditor(m.id); } }]),
      ...(m.embedded ? [{ label: $t('加入素材庫'), action: () => S.addModuleToLibrary(m.id) }] : []),
      { label: $t('複製為新模組'), action: () => openModuleEditor(S.forkModule(m.id)) },
      ...(m.builtin
        ? []
        : [
            { separator: true as const },
            { label: $t('刪除模組'), danger: true, action: () => { if (!S.removeModule(m.id)) toast($t('還有片段 / 特效在用這個模組，不能刪除'), 'error'); } },
          ]),
    ]);
  };

  const comboMenu = (e: React.MouseEvent, c: FxCombo) => {
    e.preventDefault();
    e.stopPropagation();
    const P = usePrefs.getState();
    const ids = (() => {
      const st = useStore.getState();
      const l = useSession.getState().selected.filter((k) => k.startsWith('clip:')).map((k) => k.slice(5));
      if (!l.length && useSession.getState().selection?.type === 'clip') l.push(useSession.getState().selection!.id);
      return l;
    })();
    openMenu(e.clientX, e.clientY, [
      { label: $t('在播放頭加入'), action: () => apply(c.id) },
      { label: $t('選取片段的片段特效'), action: ids.length ? () => ids.forEach((cid) => useStore.getState().addClipFx(cid, c.id)) : undefined },
      { label: $t('用時間軸畫面試看'), shortcut: $t('Alt+點擊'), action: () => togglePreview(c.id, true) },
      ...(c.builtin
        ? []
        : [
            { separator: true as const },
            {
              label: $t('重新命名…'),
              action: async () => {
                const n = await promptDialog({ title: $t('重新命名組合'), value: c.name });
                if (n?.trim()) P.set({ fxCombos: usePrefs.getState().fxCombos.map((x) => (x.id === c.id ? { ...x, name: n.trim() } : x)) });
              },
            },
            { label: $t('刪除組合'), danger: true, action: () => P.set({ fxCombos: usePrefs.getState().fxCombos.filter((x) => x.id !== c.id) }) },
          ]),
    ]);
  };

  const bgMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const L = useLayout.getState();
    openMenu(e.clientX, e.clientY, [
      { label: $t('新增自訂模組'), action: () => newModule(kind) },
      { separator: true },
      { label: $t('清單檢視'), checked: view === 'list', action: () => L.set({ libView: { ...L.libView, [kind]: 'list' } }) },
      { label: $t('格狀檢視'), checked: view === 'grid', action: () => L.set({ libView: { ...L.libView, [kind]: 'grid' } }) },
    ]);
  };

  return (
    <div className="lib" onContextMenu={(e) => (onPick ? e.preventDefault() : bgMenu(e))}>
      <LibToolbar id={kind} query={q} setQuery={setQ} filter={{ active: cat !== 'all', reset: () => setCat('all') }}>
        <button className="lib-add" title={$t('新增自訂模組')} onClick={() => newModule(kind)}><Plus size={15} /></button>
      </LibToolbar>
      <LibFilter id={kind} cats={cats.map((c) => ({ ...c, count: ofKind.filter((m) => c.id !== 'combo' && inCat(m, c.id)).length + combos.filter((x) => comboInCat(x, c.id)).length }))} cur={cat} set={setCat} />
      <div className="lib-body" onClick={onBlank(onPick ? undefined : stopPreviewFx)} onDoubleClick={onBlank(onPick ? undefined : () => newModule(kind))}>
        {modules.length === 0 && comboList.length === 0 && (
          <p className="muted small center">{cat === 'fav' ? $t('還沒有我的最愛') : cat === 'custom' ? $t('還沒有自訂模組') : cat === 'project' ? $t('沒有專案模組') : $t('沒有符合的模組')}</p>
        )}
        <div ref={gridRef} className={view === 'grid' ? 'lib-grid mods' : 'lib-list'}>
          {comboList.map(comboCard)}
          {modules.map((m) => (
            <div
              key={m.id}
              data-module-id={m.id}
              data-sort-key={sortable ? m.id : undefined}
              className={`lib-item mod mk-${kind} ${!onPick && previewing === m.id ? 'previewing' : ''} ${!onPick && focus.id === m.id && previewing === m.id ? 'selected' : ''} ${current === m.id ? 'current' : ''}`}
              onPointerDown={(e) => startLibraryDrag(e, { kind: 'module', id: m.id, moduleKind: kind }, displayName(m.name), undefined, onPick ? undefined : sortOpts(m.id))}
              onClick={(e) => (onPick ? onPick(m.id) : togglePreview(m.id, e.altKey && kind !== 'remap'))}
              onContextMenu={(e) => (onPick ? e.preventDefault() : itemMenu(e, m))}
            >
              <ModuleThumb m={m} />
              {m.embedded && <span className="proj-mark" title={$t('專案模組')}><Package size={11} /></span>}
              <FavButton on={favSet.has(m.id)} toggle={() => toggleFav(m.id)} />
              <div className="lib-meta">
                {/* 名稱提示只放在名稱上：整張卡片都有 title 的話，滑到角落的圖示時瀏覽器會一直顯示卡片的提示 */}
                <div className="lib-name" title={onPick ? $t('{0}（點一下加入）', displayName(m.name)) : displayName(m.name)}>{!onPick && previewing === m.id && <Play size={10} fill="currentColor" />} {displayName(m.name)}</div>
                {view === 'list' && !m.builtin && <div className="lib-sub">{m.embedded ? $t('專案') : $t('自訂')}</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 速度模式：跟遮罩形狀一樣，按了打開「變速」素材庫的小視窗來挑（片段、特效軌的變速方塊共用） */
function RemapPick({ remap, onPick }: { remap: Clip['remap']; onPick: (moduleId: string) => void }) {
  const current = remap.beat ? beatModuleId(remap.beat.variant) : remap.moduleId;
  const m = useStore((s) => s.modules.find((x) => x.id === current));
  return (
    <button
      className="shape-pick"
      title={$t('選擇速度模式')}
      onClick={(e) => openPicker(e.currentTarget, $t('變速'), (close) => <ModuleLibrary kind="remap" current={current} onPick={(id) => { onPick(id); close(); }} />)}
    >
      {m && <RemapThumb m={m} />}
      <span className="shape-pick-name">{remap.beat ? $t(SPEED_NAMES[remap.beat.variant]) : m ? displayName(m.name) : ''}</span>
      <ChevronDown size={12} />
    </button>
  );
}
const ClipRemapPick = ({ clip }: { clip: Clip }) => <RemapPick remap={clip.remap} onPick={(id) => useStore.getState().setRemap(clip.id, id)} />;
function RemapThumb({ m }: { m: Module }) {
  const url = useModuleThumb(m);
  return <span className="remap-pick-thumb" style={url ? { backgroundImage: `url(${url})` } : undefined} />;
}

// ───────────────────────── 屬性（效果控制） ─────────────────────────

// 從素材庫 / 時間軸把轉場、變速、片段特效、遮罩加到片段上 → 屬性面板捲到新加的那一塊
useStore.subscribe((s, p) => {
  if (s.clips === p.clips && s.effects === p.effects) return;
  const sel = useSession.getState().selection;
  if (!sel) return;
  if (sel.type === 'effect' && !p.effects.some((e) => e.id === sel.id)) return focusSection('@top');
  if (sel.type !== 'clip') return;
  const c = s.clips.find((x) => x.id === sel.id);
  const pc = p.clips.find((x) => x.id === sel.id);
  if (!c || !pc || c === pc) return;
  const added = (c.effects ?? []).find((f) => !(pc.effects ?? []).some((x) => x.id === f.id));
  if (added) return focusSection(added.base ? 'clipmask' : `cfx.${added.id}`);
  if (c.remap.moduleId !== pc.remap.moduleId) focusSection('speed');
});

useSession.subscribe((s, p) => {
  if (s.selection?.type === 'transition' && s.selection !== p.selection) focusSection('@top');
});

export function InspectorPanel() {
  const sel = useSession((s) => s.selection);
  const source = useSource((s) => (s.open && s.inspect ? s.mediaId : null));
  if (source) return <div className="inspector-panel"><MediaInspector id={source} /></div>;
  return (
    <div className="inspector-panel">
      {!sel && <div className="empty">{$t('在時間軸上選取片段、轉場或特效')}</div>}
      {sel?.type === 'clip' && <ClipInspector id={sel.id} />}
      {sel?.type === 'transition' && <TransitionInspector key={sel.id} selId={sel.id} />}
      {sel?.type === 'effect' && <EffectInspector id={sel.id} />}
      {sel?.type === 'audio' && <AudioInspector id={sel.id} />}
      {sel?.type === 'anim' && <AnimInspector id={sel.id} />}
    </div>
  );
}

/** 屬性面板標題：種類 + 名稱（可以重新命名，太長會變成 …） */
/** tag：種類標籤後面的小標籤（例如特效方塊疊加了幾個特效） */
export function Title({ kind, label, name, onRename, tag }: { kind: string; label: string; name: string; onRename?: (n: string) => void; tag?: React.ReactNode }) {
  const [edit, setEdit] = useState(false);
  const finish = (v: string | null) => {
    setEdit(false);
    if (v !== null && v !== name) onRename?.(v);
  };
  return (
    <span className="ec-title">
      <span className={`kind ${kind}`}>{label}</span>
      {tag}
      {edit ? (
        <input
          className="name-input"
          autoFocus
          defaultValue={name}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => finish(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') finish(e.currentTarget.value);
            if (e.key === 'Escape') finish(null);
          }}
        />
      ) : (
        <span className="ec-name" title={onRename ? $t('{0}（雙擊重新命名）', name) : name} onDoubleClick={() => onRename && setEdit(true)}>
          {name}
        </span>
      )}
      {onRename && !edit && (
        <button className="ec-icon" title={$t('重新命名')} onClick={() => setEdit(true)}>
          <Pencil size={12} />
        </button>
      )}
    </span>
  );
}

function ModuleSelect({ kind, value, onChange, allowNone }: { kind: ModuleKind; value: string | null; onChange: (id: string | null) => void; allowNone?: boolean }) {
  const modules = useStore((s) => s.modules).filter((m) => m.kind === kind);
  return (
    <select className="select wide" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      {allowNone && <option value="">{$t('（無）')}</option>}
      {modules.map((m) => <option key={m.id} value={m.id}>{displayName(m.name)}</option>)}
    </select>
  );
}

/** 參數的單一控制項（不打 key 的） */
function ColorParamWidget({ value, onChange, onSample }: { value: string; onChange: (v: string) => void; onSample?: (hex: string) => void }) {
  const picking = useColorPick((s) => !!s.pick);
  return (
    <div className="color-pick-row">
      <input type="color" className="color" value={value} onChange={(e) => onChange(e.target.value)} />
      {onSample && <button className={`btn small-h ${picking ? 'on-accent' : ''}`} title={$t('吸取預覽顏色')} onClick={() => {
        const active = useColorPick.getState().pick;
        useColorPick.setState({ pick: active ? null : onSample });
      }}><Pipette size={13} /></button>}
    </div>
  );
}

/** point 參數（不打 key 的，例如轉場）：X / Y 兩個欄位，像素顯示 */
function PointWidget({ v, def, onChange, menu }: { v: number[]; def: number[]; onChange: (v: number[]) => void; menu?: MenuItem[] }) {
  const fmt = useStore((s) => s.format);
  return (
    <div className="point-row">
      {[0, 1].map((a) => (
        <DragNumber key={a} variant="text" value={v[a]} step={0.001} display={a ? fmt.h : fmt.w} suffix=" px" def={def[a]} menu={menu} onChange={(x) => onChange(a ? [v[0], x] : [x, v[1]])} />
      ))}
    </div>
  );
}

function ParamWidget({ d, v, onChange, sampleColor, menu }: { d: ParamDef; v: ParamValue; onChange: (v: ParamValue) => void; sampleColor?: boolean; menu?: MenuItem[] }) {
  if (d.type === 'point') return <PointWidget v={(Array.isArray(v) ? v : d.def) as number[]} def={d.def as number[]} onChange={onChange} menu={menu} />;
  if (d.type === 'curve') return <CurveEdit value={(Array.isArray(v) && v.length === 4 ? v : d.def) as Bez} onChange={onChange} none={d.none} />;
  if (d.type === 'bool') return <Switch v={Boolean(v)} on={onChange} />;
  if (d.type === 'color') return <ColorParamWidget value={String(v)} onChange={onChange} onSample={sampleColor ? onChange : undefined} />;
  return <DragNumber variant="text" value={Number(v)} step={d.type === 'int' ? 1 : undefined} min={d.min} max={d.max} decimals={d.type === 'int' ? 0 : undefined} def={Number(d.def)} menu={menu} onChange={(x) => onChange(d.type === 'int' ? Math.round(x) : x)} />;
}

/** menuOf：這個參數的右鍵選單多加的項目（例如「套用到同軌」），名稱和數值欄位都可以右鍵 */
const paramRows = (defs: ParamDef[], values: ParamValues, set: (p: ParamValues) => void, sampleColor = false, menuOf?: (d: ParamDef) => MenuItem[]) =>
  defs.map((d) => {
    const menu = menuOf?.(d);
    return { label: $t(d.label), menu, node: <ParamWidget d={d} v={values[d.name] ?? d.def} onChange={(v) => set({ ...values, [d.name]: v })} sampleColor={sampleColor && d.name === 'key'} menu={menu} /> };
  });


/**
 * 「資訊」：開始 / 長度 / 結束（＋素材）。
 * setDur：長度可以直接改（圖片、色板、文字、特效）；影片 / 音訊的長度受素材限制，用修剪。
 */
function infoRows(it: { start: number; duration: number }, media?: Media, setDur?: (v: number) => void) {
  const rows: { label: string; node: React.ReactNode }[] = [
    { label: $t('開始'), node: <span className="info-val">{tc(it.start)}</span> },
    {
      label: $t('長度'),
      node: setDur
        ? <DragNumber variant="text" value={it.duration} min={0.05} step={0.01} suffix="s" onChange={setDur} />
        : <span className="info-val">{it.duration.toFixed(2)}s</span>,
    },
    { label: $t('結束'), node: <span className="info-val">{tc(it.start + it.duration)}</span> },
  ];
  if (media) {
    const size = media.width && media.height ? `${media.width}×${media.height}` : '';
    const len = media.kind !== 'image' ? `${media.duration.toFixed(2)}s` : '';
    rows.push({ label: $t('素材'), node: <span className="info-val" title={media.name}>{[size, len].filter(Boolean).join(' · ') || media.name}</span> });
  }
  return rows;
}

/** 改速度導致片段變長時，不能蓋到同軌下一個片段：回傳允許的最大長度 */
function maxDurFor(type: 'clip' | 'audio' | 'effect', it: { id: string; start: number; duration: number; trackId: string }) {
  const s = useStore.getState();
  return nextStart(spansOf(s, new Set([`${type}:${it.id}`])), laneOf(type, it.trackId), it.start + it.duration) - it.start;
}

/** 變速時保持音調：開 = 只變速度；關 = 像錄音帶一樣音調跟著變 */
const PitchSwitch = ({ v, on }: { v: boolean; on: (v: boolean) => void }) => (
  <span className="pitch-row" title={$t('開：變速時音調不變（人聲不會變尖 / 變低沉）；關：音調跟著速度變')}>
    <Switch v={v} on={on} />
  </span>
);

/** 跟隨目標開關；調過位置時旁邊有「重設」 */
const FollowSwitch = ({ on, set, reset, apply }: { on: boolean; set: (v: boolean) => void; reset: FollowMap | null; apply: (m: FollowMap) => void }) => (
  <span className="row-inline">
    <Switch v={on} on={set} />
    {reset && <button className="link" onClick={() => apply(reset)}>{$t('重設')}</button>}
  </span>
);

/** 追蹤的進度 / 失敗重試（打開時就開始在背景算） */
function TrackStatus({ clip, media }: { clip: Clip; media: Media }) {
  const st = useSubjectStatus(clip, media);
  if (st.pct !== null) {
    return (
      <span className="matte-status">
        <span className="matte-bar"><i style={{ width: `${st.pct}%` }} /></span>
        <span className="muted small">{st.pct}%</span>
      </span>
    );
  }
  if (st.err) return <button className="btn small" title={st.err} onClick={st.retry}><TriangleAlert size={12} /> {$t('重試')}</button>;
  return <span className="muted small"><CircleCheck size={12} /> {$t('完成')}</span>;
}

/** 自訂目標：框選 / 重新框選（在目前這一格加錨點）、清除 */
function BoxTargetRow({ clip }: { clip: Clip }) {
  const picking = useBoxPick((s) => s.clipId === clip.id);
  const anchors = clip.subject?.kind === 'box' ? clip.subject.anchors : [];
  const pick = () => (picking ? stopBoxPick() : startBoxPick(clip.id));
  return (
    <span className="matte-status">
      <button className={`btn small-h ${picking ? 'on-accent' : ''}`} onClick={pick}>
        <SquareDashedMousePointer size={12} /> {anchors.length ? $t('重新框選') : $t('框選目標')}
      </button>
      {anchors.length > 1 && <span className="muted small">{$t('錨點 {0}', anchors.length)}</span>}
      {anchors.length > 0 && (
        <button className="btn small-h" title={$t('清除')} onClick={() => useStore.getState().updateClip(clip.id, { subject: { kind: 'box', anchors: [] } })}>
          <Trash2 size={12} />
        </button>
      )}
    </span>
  );
}

/** AI 去背的計算進度 / 失敗重試 */
/** 開啟「修正去背」視窗（補上 / 擦掉） */
function MatteFixButton({ clip }: { clip: Clip }) {
  const [open, setOpen] = useState(false);
  const on = !!clipEdit(clip);
  return (
    <>
      <button className={`btn small-h ${on ? 'on-accent' : ''}`} onClick={() => setOpen(true)}><Scissors size={12} /> {$t('修正遮罩')}</button>
      {open && createPortal(<ClipCutoutEditor clipId={clip.id} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function MatteStatus({ clip, media }: { clip: Clip; media: Media }) {
  useMatte((s) => s.ver);
  const job = useMatte((s) => s.jobs[media.id]);
  const err = useMatte((s) => s.errors[media.id]);
  const modules = useStore((s) => s.modules);
  const map = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  const retry = () => {
    useMatte.setState({ errors: { ...useMatte.getState().errors, [media.id]: '' } });
    void ensureMatte(media, matteFrames(clip, media, map));
  };
  // 跟時間軸的進度條、預覽同一個算法：片段裡有多少比例已經有遮罩
  const cov = matteCoverage(clip, media, map, 100);
  let ready = 0;
  for (const v of cov) ready += v;
  if (ready === cov.length) return <span className="muted small"><CircleCheck size={12} /> {$t('完成')}</span>;
  if (err && !job) return <button className="btn small" title={err} onClick={retry}><TriangleAlert size={12} /> {$t('重試')}</button>;
  return (
    <span className="matte-status">
      <span className="matte-bar"><i style={{ width: `${ready}%` }} /></span>
      <span className="muted small">{ready}%</span>
    </span>
  );
}

/** 文字片段的內容與樣式 */
function textSection(clip: Clip & { text: TextStyle }): Section {
  // 靠左 / 靠右對齊時，改內容或樣式後對齊的那一邊不動
  const set = (p: Partial<TextStyle>) => updateText(clip.id, p);
  const t = clip.text;
  const sh = shadowOf(t);
  // 所在的影片軌有接收字幕 → 可以把設定套用到全部字幕
  const captioned = !useStore.getState().tracks.video.find((t) => t.id === clip.trackId)?.noCaptions;
  return {
    id: 'text',
    title: $t('文字'),
    actions: (
      <>
        {captioned && <button className="ec-icon" title={$t('套用到全部字幕')} onClick={(e) => captionApplyMenu(e, clip.id)}><CopyCheck size={13} /></button>}
        <button className="ec-icon" title={$t('存成我的樣式')} onClick={() => saveTextStyle(clip.id)}><BookmarkPlus size={13} /></button>
      </>
    ),
    rows: [
      {
        label: $t('內容'),
        node: <textarea className="text-area" rows={Math.min(6, Math.max(1, t.text.split('\n').length))} value={t.text} onChange={(e) => set({ text: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />,
      },
      {
        label: $t('字型'),
        node: (
          <select className="select wide" value={t.font} onChange={(e) => set({ font: e.target.value })}>
            {!FONTS.some((f) => f.id === t.font) && <option value={t.font}>{t.font}</option>}
            {FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        ),
      },
      { label: $t('大小'), node: <DragNumber variant="text" value={t.size} min={8} max={600} step={1} decimals={0} suffix=" px" def={DEFAULT_TEXT.size} onChange={(v) => set({ size: Math.round(v) })} /> },
      { label: $t('填色'), node: <PaintEdit value={t.fill} onChange={(fill) => set({ fill })} /> },
      {
        label: $t('樣式'),
        node: (
          // 粗體 / 斜體（各自開關）跟對齊（三選一）分成兩組
          <div className="seg-group">
            <SegToggles className="small-seg" items={[
              { key: 'b', v: !!t.bold, on: (v) => set({ bold: v }), label: <Bold size={13} />, title: $t('粗體') },
              { key: 'i', v: !!t.italic, on: (v) => set({ italic: v }), label: <Italic size={13} />, title: $t('斜體') },
            ]} />
            <Seg className="small-seg" value={t.align ?? 'center'} on={(a) => set({ align: a })} opts={[
              { v: 'left' as const, label: <AlignLeft size={13} />, title: $t('靠左') },
              { v: 'center' as const, label: <AlignCenter size={13} />, title: $t('置中') },
              { v: 'right' as const, label: <AlignRight size={13} />, title: $t('靠右') },
            ]} />
          </div>
        ),
      },
      { label: $t('行高'), node: <DragNumber variant="text" value={t.lineHeight} min={0.6} max={3} step={0.05} def={DEFAULT_TEXT.lineHeight} onChange={(v) => set({ lineHeight: v })} /> },
      {
        label: $t('限制寬度'),
        node: (
          <span className="row-inline">
            <Switch v={!!t.wrap} on={(v) => set({ wrap: v ? WRAP_DEFAULT : undefined })} />
            {!!t.wrap && <DragNumber variant="text" value={Math.round(t.wrap * 100)} min={10} max={100} step={1} decimals={0} def={WRAP_DEFAULT * 100} suffix="%" onChange={(v) => set({ wrap: Math.round(v) / 100 })} />}
          </span>
        ),
      },
      // 多層外框：第一層最靠近字，後面每一層接在前一層外面
      {
        label: $t('外框'),
        node: (
          <button className="btn small-h" disabled={t.strokes.length >= MAX_STROKES} onClick={() => set({ strokes: [...t.strokes, newStroke(t.strokes.length ? '#ffffff' : '#000000', 8)] })}>
            <Plus size={12} /> {$t('新增外框')}
          </button>
        ),
      },
      ...t.strokes.flatMap((k, i) => {
        const setK = (p: Partial<Stroke>) => set({ strokes: t.strokes.map((x, j) => (j === i ? { ...x, ...p } : x)) });
        return [
          {
            label: $t('外框 {0}', i + 1),
            node: (
              <div className="stroke-head">
                <PaintEdit value={k.paint} onChange={(paint) => setK({ paint })} />
                <button className="ec-icon danger" title={$t('移除外框')} onClick={() => set({ strokes: t.strokes.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
              </div>
            ),
          },
          {
            label: $t('粗細 / 轉角'),
            node: (
              <div className="stroke-head">
                <DragNumber variant="text" value={k.width} min={0} max={60} step={0.5} suffix=" px" def={8} onChange={(width) => setK({ width })} />
                <select className="select" value={k.join} onChange={(e) => setK({ join: e.target.value as Stroke['join'] })}>
                  <option value="round">{$t('圓角')}</option>
                  <option value="miter">{$t('尖角')}</option>
                  <option value="bevel">{$t('斜切')}</option>
                </select>
              </div>
            ),
          },
        ];
      }),
      { label: $t('底框顏色'), node: <input type="color" className="color" value={t.bg} onChange={(e) => set({ bg: e.target.value })} /> },
      { label: $t('底框不透明度'), node: <DragNumber variant="text" value={t.bgOpacity} min={0} max={1} step={0.01} display={100} suffix="%" def={0} onChange={(v) => set({ bgOpacity: v })} /> },
      { label: $t('陰影'), node: <Switch v={!!sh} on={(v) => set({ shadow: v ? defaultShadow(t.size) : null })} /> },
      ...(sh
        ? (() => {
            const setSh = (p: Partial<Shadow>) => set({ shadow: { ...sh, ...p } });
            return [
              { label: $t('陰影顏色'), node: <input type="color" className="color" value={sh.color} onChange={(e) => setSh({ color: e.target.value })} /> },
              { label: $t('陰影不透明度'), node: <DragNumber variant="text" value={sh.opacity} min={0} max={1} step={0.01} display={100} suffix="%" def={0.8} onChange={(opacity) => setSh({ opacity })} /> },
              { label: $t('陰影角度'), node: <DragNumber variant="text" value={sh.angle} min={-360} max={360} step={1} decimals={0} suffix="°" def={90} onChange={(v) => setSh({ angle: Math.round(v) })} /> },
              { label: $t('陰影距離'), node: <DragNumber variant="text" value={sh.distance} min={0} max={200} step={0.5} suffix=" px" def={defaultShadow(t.size).distance} onChange={(distance) => setSh({ distance })} /> },
              { label: $t('陰影模糊'), node: <DragNumber variant="text" value={sh.blur} min={0} max={200} step={0.5} suffix=" px" def={defaultShadow(t.size).blur} onChange={(blur) => setSh({ blur })} /> },
            ];
          })()
        : []),
    ],
    onReset: () => set({ ...DEFAULT_TEXT, text: t.text }),
  };
}

function ClipInspector({ id }: { id: string }) {
  useMaskEdit((s) => s.key); // 遮罩「在預覽中編輯」狀態改變時重畫
  const clip = useStore((s) => s.clips.find((c) => c.id === id));
  const media = useStore((s) => s.media.find((m) => m.id === clip?.mediaId));
  const remapMod = useStore((s) => s.modules.find((m) => m.id === clip?.remap.moduleId));
  useBeatVersion();
  const time = useSession((s) => s.time);
  const modules = useStore((s) => s.modules);
  const ownAudio = clip && clipAudioInput(clip);
  const ownChannels = useSourceChannels(media && !media.missing ? media.url : undefined);
  // 編輯視窗正在編輯這個片段的聲音：只顯示聲音屬性
  const audioOnly = useClipAudioEdit((s) => s.id === id);
  if (!clip) return null;
  if (audioOnly && ownAudio) return (
    <div className="clip-inspector">
      <EffectControls host={audioHost(clip.id)!} sections={[audioSoundSection(ownAudio, ownChannels, false, true), ...audioFxSections(ownAudio)]}
        title={<Title kind="k-audio" label={$t('原音')} name={media?.name ?? $t('原音')} />} />
    </div>
  );
  const { updateClip } = useStore.getState();
  const host = clipHost(clip.id)!;
  const local = Math.min(clip.duration, Math.max(0, time - clip.start));
  const nowLocal = () => Math.min(clip.duration, Math.max(0, useSession.getState().time - clip.start));
  // 數值欄右鍵「套用到同軌」（等比例縮放時 X / Y 一起）
  const chs = clipChannels(clip, local).map((c) => ({ ...c, menu: clipPropMenu(clip.id, [c.id, ...(c.partner ? [c.partner.id] : [])] as AnimProp[], nowLocal) }));
  const isText = !!clip.text;
  const isVideo = !isText && media?.kind === 'video';

  /** 改速度參數時，長度與關鍵影格一起縮放（2× → 長度減半） */
  const onRemapParams = (p: ParamValues) => {
    if (clip.remap.moduleId === 'remap-speed') {
      const oldSp = Number(clip.remap.params.speed ?? 1);
      const newSp = Number(p.speed ?? 1);
      if (newSp > 0 && Math.abs(newSp - oldSp) > 1e-6) {
        const s = oldSp / newSp;
        const keys = Object.fromEntries(Object.entries(clip.keys).map(([k, l]) => [k, l!.map((x) => ({ ...x, t: x.t * s }))]));
        // 變慢會變長：最多長到下一個片段開頭（同軌不能重疊）
        const duration = Math.min(clip.duration * s, maxDurFor('clip', clip));
        return updateClip(clip.id, { remap: { ...clip.remap, params: p }, duration, keys, ...(clip.audio ? { audio: { ...clip.audio, keys: scaleKeyMap(clip.audio.keys, duration / clip.duration), fx: scaleAudioFx(clip.audio.fx, duration / clip.duration) } } : {}) });
      }
    }
    updateClip(clip.id, { remap: { ...clip.remap, params: p } });
  };

  // 圖片 / 色板 / 文字的長度可以直接改（最多到同軌下一個片段）
  const still = isText || media?.kind === 'image';
  const setDur = still ? (v: number) => updateClip(clip.id, { duration: Math.max(0.05, Math.min(v, maxDurFor('clip', clip))) }) : undefined;
  const sections: Section[] = [
    { id: 'info', title: $t('資訊'), rows: infoRows(clip, isText ? undefined : media, setDur) },
    ...(isText ? [textSection(clip as Clip & { text: TextStyle })] : []),
    {
      id: 'motion',
      title: $t('運動'),
      menu: () => clipGroupMenu(clip.id, 'motion'),
      channels: chs.filter((c) => c.id !== 'opacity'),
      // 等比例縮放開關（鎖上：改縮放 X / Y 其中一個，另一個依比例跟著變；縮放可以是負數 = 翻轉）
      actions: (
        <button
          className={`ec-icon ${clip.scaleUnlinked ? '' : 'on'}`}
          title={clip.scaleUnlinked ? $t('縮放 X / Y 各自調整（點一下改成等比例）') : $t('等比例縮放（點一下讓 X / Y 各自調整）')}
          onClick={() => updateClip(clip.id, { scaleUnlinked: !clip.scaleUnlinked || undefined })}
        >
          {clip.scaleUnlinked ? <Unlink2 size={13} /> : <Link2 size={13} />}
        </button>
      ),
      onReset: () => {
        const keys = { ...clip.keys };
        delete keys.x; delete keys.y; delete keys.scaleX; delete keys.scaleY; delete keys.rotation;
        updateClip(clip.id, { keys, transform: { ...clip.transform, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 } });
      },
    },
    {
      id: 'opacity',
      title: $t('不透明度'),
      menu: () => clipGroupMenu(clip.id, 'opacity'),
      channels: chs.filter((c) => c.id === 'opacity'),
      rows: [
        {
          label: $t('混合模式'),
          node: (
            <select className="select" value={clip.blend ?? 'normal'} onChange={(e) => updateClip(clip.id, { blend: e.target.value === 'normal' ? undefined : (e.target.value as BlendMode) })}>
              {Object.entries(BLENDS()).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ),
        },
      ],
      onReset: () => {
        const keys = { ...clip.keys };
        delete keys.opacity;
        updateClip(clip.id, { keys, blend: undefined, transform: { ...clip.transform, opacity: 1 } });
      },
    },
  ];
  if (!isText) sections.push(
    {
      id: 'frame',
      title: $t('畫面'),
      menu: () => clipGroupMenu(clip.id, 'frame'),
      rows: [
        {
          label: $t('填滿模式'),
          node: (
            <select className="select" value={clip.fit} onChange={(e) => updateClip(clip.id, { fit: e.target.value as Fit })}>
              {Object.entries(FITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ),
        },
      ],
      onReset: () => updateClip(clip.id, { fit: 'cover', flipX: false, transform: { ...DEFAULT_TRANSFORM }, keys: {} }),
    },
  );
  sections.push(clipMaskSection(clip, local));
  if (!isText && media && (media.kind === 'video' || media.kind === 'image')) sections.push({
    id: 'matte',
    title: $t('AI 去背'),
    rows: [
      { label: $t('啟用'), node: <Switch v={!!clip.aiMatte} on={(v) => updateClip(clip.id, { aiMatte: v || undefined })} /> },
      ...(clip.aiMatte ? [
        { label: $t('狀態'), node: <MatteStatus clip={clip} media={media} /> },
        { label: $t('修正'), node: <MatteFixButton clip={clip} /> },
      ] : []),
    ],
    onReset: () => updateClip(clip.id, { aiMatte: undefined, matteEdit: undefined }),
  });
  if (!isText && media && (media.kind === 'video' || media.kind === 'image')) {
    const setKind = (k: string) => {
      const subject: Subject | undefined = k === 'face' ? { kind: 'face' } : k === 'box' ? { kind: 'box', anchors: clip.subject?.kind === 'box' ? clip.subject.anchors : [] } : undefined;
      updateClip(clip.id, { subject });
      if (subject?.kind === 'box' && !subject.anchors.length) startBoxPick(clip.id);
      else stopBoxPick();
    };
    sections.push({
      id: 'track',
      title: $t('追蹤'),
      rows: [
        {
          label: $t('對象'),
          node: (
            <select className="select" value={clip.subject?.kind ?? ''} onChange={(e) => setKind(e.target.value)}>
              <option value="">{$t('無')}</option>
              <option value="face">{$t('臉部')}</option>
              <option value="box">{$t('自訂')}</option>
            </select>
          ),
        },
        ...(clip.subject?.kind === 'box' ? [{ label: $t('目標'), node: <BoxTargetRow clip={clip} /> }] : []),
        ...(tracking(clip) ? [{ label: $t('狀態'), node: <TrackStatus clip={clip} media={media} /> }] : []),
        // 跟隨鏡頭：片段的位置跟著目標（縮放照片段自己的，可以打關鍵影格）
        ...(tracking(clip) ? [{ label: $t('跟隨鏡頭'), node: <Switch v={!!clip.followCam}
          on={(v) => updateClip(clip.id, { followCam: v ? { edge: true, smooth: 0.3 } : undefined })} /> }] : []),
        ...(tracking(clip) && clip.followCam ? [
          // 縮放：固定（= 片段自己的縮放，可以打關鍵影格）或跟主體大小（人走近走遠都一樣大）
          { label: $t('縮放'), node: <Seg value={clip.followCam.fill ? 'fill' : 'fixed'}
            on={(v) => updateClip(clip.id, { followCam: { ...clip.followCam, fill: v === 'fill' ? 0.4 : undefined } })}
            opts={[{ v: 'fixed', label: $t('固定') }, { v: 'fill', label: $t('主體大小') }]} /> },
          clip.followCam.fill
            ? { label: $t('主體大小'), node: <DragNumber value={Math.round(clip.followCam.fill * 100)} min={5} max={100} step={1} suffix="%" def={40}
              onChange={(v) => updateClip(clip.id, { followCam: { ...clip.followCam, fill: v / 100 } })} /> }
            : { label: $t('縮放'), node: <DragNumber value={Math.round(Math.abs(clipTransformAt(clip, local).scaleX) * 100)} min={10} max={1000} step={1} suffix="%" def={100}
              onChange={(v) => { const cur = clipTransformAt(clip, local), k = v / 100;
                updateClip(clip.id, setPropsAt(clip, { scaleX: Math.sign(cur.scaleX || 1) * k, scaleY: Math.sign(cur.scaleY || 1) * k }, local)); }} /> },
          { label: $t('推近'), node: <DragNumber value={Math.round((clip.followCam.push ?? 1) * 100)} min={50} max={300} step={1} suffix="%" def={100}
            onChange={(v) => updateClip(clip.id, { followCam: { ...clip.followCam, push: v === 100 ? undefined : v / 100 } })} /> },
          { label: $t('不露邊'), node: <Switch v={!!clip.followCam.edge} on={(v) => updateClip(clip.id, { followCam: { ...clip.followCam, edge: v || undefined } })} /> },
          { label: $t('平滑'), node: <DragNumber value={clip.followCam.smooth ?? 0} min={0} max={2} step={0.05} decimals={2} suffix="s" def={0.3}
            onChange={(v) => updateClip(clip.id, { followCam: { ...clip.followCam, smooth: v || undefined } })} /> },
        ] : []),
      ],
      onReset: () => (updateClip(clip.id, { subject: undefined, followCam: undefined }), stopBoxPick()),
    });
  }

  if (isVideo && clip.remap.moduleId === 'remap-beat' && clip.remap.beat) {
    const beat = clip.remap.beat;
    sections.push({
      id: 'speed', title: $t('變速'), rows: [
        { label: $t('模式'), node: <ClipRemapPick clip={clip} /> },
        { label: $t('強度'), node: <DragNumber value={Math.round(beat.intensity * 100)} min={0} max={100} step={1} suffix="%" def={50}
          onChange={(v) => updateClip(clip.id, { remap: { ...clip.remap, beat: { ...beat, intensity: v / 100 } } })} /> },
        { label: '', node: <button className="btn" onClick={() => updateClip(clip.id, { remap: alignBeatRemap(clip) })}>{$t('對齊節拍')}</button> },
        { label: '', node: <button className="btn" onClick={() => updateClip(clip.id, { remap: bakeBeatRemap(clip) })}>{$t('轉成曲線')}</button> },
        ...(!beatRemapAligned(clip) ? [{ label: '', node: <span className="muted small">{$t('未對齊節拍')}</span> }] : []),
      ],
    });
  } else if (isVideo && remapMod && clip.remap.moduleId === CURVE_ID) {
    // 曲線模式：素材時間本身是一條關鍵影格曲線（往上正播、往下倒播、平的定格）
    const saveCurve = async () => {
      const keys = useStore.getState().clips.find((c) => c.id === clip.id)?.remap.keys ?? [];
      if (keys.length < 2) return toast($t('曲線至少要兩個關鍵影格'), 'error');
      const name = await promptDialog({ title: $t('存到素材庫'), value: $t('自訂曲線') });
      if (!name?.trim()) return;
      useStore.getState().createModule('remap', { name: name.trim(), code: curveCode(keysToCurve(keys, clip.duration)) });
      toast($t('已存到素材庫'));
    };
    sections.push({
      id: 'speed',
      title: $t('速度 / 時間重映射'),
      channels: [curveChannel(clip, media, local)],
      rows: [
        { label: $t('模式'), node: <ClipRemapPick clip={clip} /> },
        { label: '', node: <button className="btn small-h" title={$t('把這條曲線存成變速素材，可以套用到其他片段')} onClick={saveCurve}><Plus size={12} /> {$t('存到素材庫')}</button> },
      ],
      onReset: () => updateClip(clip.id, { remap: { moduleId: CURVE_ID, params: {}, keys: defaultCurveKeys(clip.duration) } }),
    });
  } else if (isVideo && remapMod) {
    const defs = parseParams(remapMod.code);
    sections.push({
      id: 'speed',
      title: $t('速度 / 時間重映射'),
      rows: [
        { label: $t('模式'), node: <ClipRemapPick clip={clip} /> },
        ...paramRows(defs, clip.remap.params, onRemapParams),
        ...(clip.remap.moduleId !== 'remap-speed' && clip.remap.moduleId !== 'remap-none'
          ? [{ label: $t('整體速率'), node: <DragNumber variant="text" value={clip.rate ?? 1} min={0.05} max={16} step={0.01} def={1} suffix="×" onChange={(v) => updateClip(clip.id, { rate: v })} /> }]
          : []),
      ],
      footer: clip.remap.moduleId === 'remap-none' ? undefined : <ModuleCode module={remapMod} onFork={(nid) => updateClip(clip.id, { remap: { ...clip.remap, moduleId: nid } })} />,
    });
  }
  sections.push(...clipFxSections(clip, modules, local));
  return (
    <div className="clip-inspector">
      <EffectControls
      host={host}
      sections={sections}
      extra={<AddClipFx clipId={clip.id} />}
      titleMenu={() => clipTitleMenu(clip.id)}
      title={
        <Title
          kind={isText ? 'k-text' : 'k-clip'}
          label={isText ? $t('文字') : $t('片段')}
          name={itemName('clip', clip, useStore.getState().media, modules)}
          onRename={(n) => useStore.getState().renameItem('clip', clip.id, n)}
        />
      }
      />
      {ownAudio && <EffectControls host={audioHost(clip.id)!} sections={[audioSoundSection(ownAudio, ownChannels, false, true), ...audioFxSections(ownAudio)]}
        title={<Title kind="k-audio" label={$t('原音')} name={media?.name ?? $t('原音')} />} />}
    </div>
  );
}

export type FxLike = { moduleId: string; params: ParamValues; keys?: Record<string, Keyframe[]>; mask?: Mask; audio?: Record<string, AudioDrive>; follow?: FollowMap };

/** 遮罩的屬性列：形狀（＋繪製）、在預覽中編輯、反轉，以及位置 / 大小等可打關鍵影格的屬性 */
export function maskBlock(
  f: FxLike,
  local: number,
  update: (p: Partial<FxLike>) => void,
  o: { fresh: () => FxLike | undefined; editKey?: string; drawKey?: string; ch: (id: string) => string },
) {
  const mask = { ...DEFAULT_MASK, ...f.mask };
  const setMask = (p: Partial<typeof mask>) => update({ mask: { ...mask, ...p } });
  // 片段特效的遮罩要按「在預覽中編輯」才會出現可拖曳的框（避免跟片段本身的變換框打架）
  const editKey = o.editKey;
  const editing = !editKey || useMaskEdit.getState().key === editKey;
  // 「在預覽中編輯」：切換這個遮罩在預覽畫面上的編輯框（編輯時片段本身的變換框先藏起來）
  const toggleEdit = () => {
    if (!editKey) return;
    useMaskEdit.setState({ key: useMaskEdit.getState().key === editKey ? null : editKey });
  };
  const maskRows = [
    {
      label: $t('遮罩'),
      node: (
        <div className="shape-pick-row">
          <button
            className="shape-pick"
            title={$t('選擇遮罩形狀')}
            onClick={(e) =>
              openPicker(e.currentTarget, $t('遮罩形狀'), () => (
                <MaskLibrary
                  current={o.fresh()?.mask?.shape ?? 'none'}
                  allowNone
                  drawKey={o.drawKey}
                  onPick={(sh) => {
                    setMaskShape({ ...DEFAULT_MASK, ...o.fresh()?.mask }, sh, update);
                    if (sh !== 'none' && editKey) useMaskEdit.setState({ key: editKey });
                  }}
                />
              ))
            }
          >
            <ShapeThumb id={mask.shape} path={mask.path} />
            <span className="shape-pick-name">{shapeName(mask.shape)}</span>
            <ChevronDown size={12} />
          </button>
        {o.drawKey && (
          <button className="ec-icon shape-draw" title={$t('在畫面上繪製')} onClick={() => openShapeDrawer({ target: o.drawKey })}>
            <PenTool size={13} />
          </button>
        )}
        </div>
      ),
    },
    ...(mask.shape !== 'none' && editKey
      ? [{
          label: $t('預覽'),
          node: (
            <button className={`btn small-h ${editing ? 'on-accent' : ''}`} onClick={toggleEdit} title={$t('在預覽畫面上直接拖曳調整遮罩')}>
              <SquareDashedMousePointer size={12} /> {editing ? $t('編輯中') : $t('在預覽中編輯')}
            </button>
          ),
        }]
      : []),
    ...(mask.shape !== 'none'
      ? [
          { label: $t('反轉'), node: <Switch v={mask.invert} on={(v) => setMask({ invert: v })} /> },
        ]
      : []),
  ];
  const chs = mask.shape !== 'none' ? maskChannels(f as FxItem, local).map((c) => ({ ...c, id: o.ch(c.id) })) : [];
  const reset = () => update({ mask: undefined, keys: Object.fromEntries(Object.entries(f.keys ?? {}).filter(([k]) => !k.startsWith('mask.'))) });
  return { rows: maskRows, chs, reset };
}

/**
 * 一個特效的屬性區塊：參數（含音訊反應）、遮罩。特效軌的特效與片段特效共用。
 * compact：遮罩併進參數區塊（片段特效用，比較不佔空間）
 */
export function effectSections(
  f: FxLike,
  mod: Module | undefined,
  local: number,
  update: (p: Partial<FxLike>) => void,
  o: { idBase: string; /** 從 store 拿最新的（挑選視窗開著時資料會變） */ fresh: () => FxLike | undefined; maskKey?: string; drawKey?: string; ch?: (id: string) => string; compact?: boolean; /** 這個特效是誰（右鍵「套用到相同特效」用） */ owner?: FxOwner; title?: string; actions?: React.ReactNode; badge?: React.ReactNode; dim?: boolean; onFork?: (id: string) => void; sampleColor?: boolean; /** 看的片段有追蹤：point 參數可以跟隨目標 */ tracking?: boolean; /** 加在主區塊最上面的列（特效軌方塊的追蹤軌道） */ topRows?: { label: string; node: React.ReactNode }[] },
): Section[] {
  const ch = o.ch ?? ((x: string) => x);
  const mapCh = (l: Channel[]) => l.map((c) => ({ ...c, id: ch(c.id) }));
  const defs = mod ? parseParams(mod.code) : [];
  const other = defs.filter((d) => d.type === 'bool' || d.type === 'color' || d.type === 'curve');
  const name = o.title ?? (mod ? displayName(mod.name) : $t('特效'));
  const { rows: maskRows, chs: maskChs, reset: resetMask } = maskBlock(f, local, update, { fresh: o.fresh, editKey: o.maskKey, drawKey: o.drawKey, ch });
  // 右鍵「套用到相同特效」：套用播放頭位置的值（point 參數兩軸一起）
  const owner = o.owner;
  const menuFor = (paramName: string) => {
    const d = defs.find((x) => x.name === paramName);
    if (!owner || !d) return undefined;
    return fxParamMenu(owner, d.name, () => {
      const cur = o.fresh() ?? f;
      return paramAt(d, resolveParams(defs, cur.params), cur.keys, local);
    });
  };
  // 挑選視窗開著時資料會變：一律以 store 裡最新的為準
  const setDrive = (n: string, v: AudioDrive | null) => {
    const cur = { ...((o.fresh() ?? f).audio ?? {}) };
    if (v) cur[n] = v;
    else delete cur[n];
    update({ audio: Object.keys(cur).length ? cur : undefined });
  };
  // 跟隨目標（看的片段有追蹤時）：模組標了 @follow 的 point 參數有開關，打開時不顯示 X / Y（位置跟著目標，拖預覽上的點調偏移）；
  // 沒標的 point 參數可以從右鍵打開
  const followable = o.tracking ? defs.filter((d) => d.type === 'point' && !d.fit && (d.follow || f.follow?.[d.name])) : [];
  // 跟著目標的點，和跟著它的範圍（@fit）：X / Y 都不顯示
  const following = new Set([...followable.filter((d) => followOf(d, f.follow)), ...(o.tracking ? defs.filter((d) => fitOf(d, defs, f.follow)) : [])].map((d) => d.name));
  const followRows = followable.map((d) => ({
    label: followable.length > 1 ? `${$t('跟隨目標')} · ${$t(d.label)}` : $t('跟隨目標'),
    node: <FollowSwitch on={following.has(d.name)} set={(v) => update({ follow: { ...(f.follow ?? {}), [d.name]: v ? { ...(f.follow?.[d.name] ?? {}) } : null } })} reset={followReset(d, f.follow)} apply={(m) => update({ follow: m })} />,
  }));
  const withMenu = (l: Channel[]) =>
    l
      .filter((c) => !following.has(parsePointCh(c.id)?.name ?? ''))
      .map((c) => {
        const name = parsePointCh(c.id)?.name ?? c.id;
        const d = defs.find((x) => x.name === name);
        const fm = d && o.tracking ? followMenu(d, f.follow, (m) => update({ follow: m })) : [];
        const dr = f.audio?.[name];
        const fresh = () => (o.fresh() ?? f).audio?.[name];
        const st = d?.type === 'int' ? 1 : d ? (d.max - d.min) / 200 || 0.01 : 0.01;
        const drive: Channel['drive'] = d && isNumeric(d) ? {
          on: !!dr,
          toggle: () => setDrive(name, fresh() ? null : { source: 'level', ...driveRange(mod?.id, d) }),
          rows: dr ? [
            {
              label: $t('訊號'),
              node: <select className="select drive-pick" value={dr.source} onChange={(e) => {
                const x = fresh();
                const source = e.target.value as AudioDrive['source'];
                if (x) setDrive(name, { ...x, source, ...(source === 'random' && x.seed === undefined ? { seed: Math.floor(Math.random() * 2 ** 31) } : {}) });
              }}>
                <option value="level">{$t('跟著音量')}</option>
                <option value="beat">{$t('跟著節拍')}</option>
                <option value="random">{$t('隨機')}</option>
              </select>,
            },
            ...(dr.source === 'random' ? [{
              label: $t('頻率'),
              node: <DragNumber variant="text" value={dr.rate ?? 8} min={0.5} max={60} step={0.5} decimals={1} suffix="/s" onChange={(v) => { const x = fresh(); if (x) setDrive(name, { ...x, rate: v }); }} />,
            }] : []),
            {
              label: $t('範圍'),
              node: <div className="drive-row">
                <DragNumber variant="text" value={dr.min} step={st} onChange={(v) => { const x = fresh(); if (x) setDrive(name, { ...x, min: v }); }} />
                <span className="muted">→</span>
                <DragNumber variant="text" value={dr.max} step={st} onChange={(v) => { const x = fresh(); if (x) setDrive(name, { ...x, max: v }); }} />
              </div>,
            },
            ...(dr.source === 'random' ? [] : [{
              label: $t('來源'),
              node: <SourcePick from={dr.from} title={`${$t(d.label)} · ${$t('來源')}`}
                body={() => <DriveSourceBody from={fresh()?.from} set={(from) => { const x = fresh(); if (x) setDrive(name, from ? { ...x, from } : (({ from: _, ...rest }) => rest)(x)); }} />} />,
            }]),
          ] : [],
        } : undefined;
        return { ...c, menu: [...fm, ...(menuFor(name) ?? [])], drive };
      });

  const sections: Section[] = [
    {
      id: `${o.idBase}`,
      title: name,
      badge: o.badge,
      actions: o.actions,
      dim: o.dim,
      menu: owner ? () => fxTitleMenu(owner) : undefined,
      rows: [...(o.topRows ?? []), ...followRows, ...paramRows(other, f.params, (p) => update({ params: p }), o.sampleColor, (d) => menuFor(d.name) ?? []), ...(o.compact ? maskRows : [])],
      channels: [...(mod ? mapCh(withMenu(fxChannels(f as FxItem, mod.code, local))) : []), ...(o.compact ? maskChs : [])],
      onReset: () => update({ params: {}, keys: {}, audio: undefined, ...(o.compact ? { mask: undefined } : {}) }),
      footer: (
        <>
          {mod && <ModuleCode module={mod} onFork={(nid) => (o.onFork ?? ((x: string) => update({ moduleId: x })))(nid)} />}
        </>
      ),
    },
  ];
  if (!o.compact) {
    sections.push({ id: `${o.idBase}.mask`, title: $t('遮罩'), rows: [{ ...maskRows[0], label: $t('形狀') }, ...maskRows.slice(1)], channels: maskChs, onReset: resetMask });
  }
  return sections;
}

/** 打開音訊反應時的預設範圍：預設值 → 最大值；變化太大的參數在這裡縮小幅度 */
const DRIVE_RANGE: Record<string, Record<string, { min: number; max: number }>> = {
  // 暗角：越大聲，中間亮的範圍稍微收一點
  'fx-vignette': { size: { min: 0.55, max: 0.42 } },
};
const driveRange = (moduleId: string | undefined, d: ParamDef) =>
  (moduleId && DRIVE_RANGE[moduleId]?.[d.name]) || { min: Number(d.def), max: d.max };

/** 音訊反應的來源：顯示目前聽哪些軌道，按了打開小視窗挑（跟遮罩形狀、變速一樣） */
function SourcePick({ from, title, body }: { from: AudioFrom | undefined; title: string; body: () => React.ReactNode }) {
  const label = hasFrom(from)
    ? [...(from.audio ?? []).map((i) => $t('音訊 {0}', i + 1)), ...(from.video ?? []).map((i) => $t('影片 {0}', i + 1))].join('、')
    : $t('全部');
  return (
    <button className="shape-pick drive-pick" title={label} onClick={(e) => openPicker(e.currentTarget, title, body, { w: 220 })}>
      <span className="shape-pick-name">{label}</span>
      <ChevronDown size={12} />
    </button>
  );
}

/** 來源挑選視窗：全部，或勾選音訊軌 / 影片軌（影片片段本身的聲音），可以多選 */
function DriveSourceBody({ from, set }: { from: AudioFrom | undefined; set: (f: AudioFrom | undefined) => void }) {
  const tracks = useStore((s) => s.tracks);
  const flip = (kind: 'audio' | 'video', id: string) => {
    const cur = from?.[kind] ?? [];
    const order = tracks[kind].map((t) => t.id);
    const l = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const next: AudioFrom = { ...from, [kind]: l.length ? l : undefined };
    set(hasFrom(next) ? next : undefined);
  };
  return (
    <div className="src-pick">
      <Check v={!hasFrom(from)} on={() => set(undefined)}>{$t('全部')}</Check>
      <div className="src-pick-title">{$t('音訊軌')}</div>
      {tracks.audio.map((t, i) => <Check key={t.id} v={!!from?.audio?.includes(t.id)} on={() => flip('audio', t.id)}>{t.name ?? $t('音訊 {0}', i + 1)}</Check>)}
      <div className="src-pick-title">{$t('影片軌')}</div>
      {tracks.video.map((t, i) => <Check key={t.id} v={!!from?.video?.includes(t.id)} on={() => flip('video', t.id)}>{t.name ?? $t('影片 {0}', i + 1)}</Check>)}
    </div>
  );
}

/** 片段本身的遮罩（一個，排在所有片段特效之後；要疊更多遮罩用「加入片段遮罩…」） */
function clipMaskSection(clip: Clip, local: number): Section {
  const S = useStore.getState();
  const base = clip.effects?.find((f) => f.base);
  const fresh = () => useStore.getState().clips.find((c) => c.id === clip.id)?.effects?.find((x) => x.base);
  const update = (p: Partial<FxLike>) => {
    const id = fresh()?.id ?? ensureClipBaseMask(clip.id);
    if (id) S.updateClipFx(clip.id, id, p as Partial<ClipFx>);
  };
  const f: FxLike = base ?? { moduleId: CLIP_MASK_ID, params: {} };
  const key = base ? cfxMaskKey(base.id) : undefined;
  const { rows, chs } = maskBlock(f, local, update, {
    fresh,
    editKey: key,
    drawKey: key ?? `clip:${clip.id}`,
    ch: (c) => (base ? cfxCh(base.id, c) : c),
  });
  return { id: 'clipmask', title: $t('遮罩'), rows: [{ ...rows[0], label: $t('形狀') }, ...rows.slice(1)], channels: chs, onReset: () => {
    if (base) S.removeClipFx(clip.id, base.id);
  } };
}

/** 片段特效的區塊（每個特效一組，可以開關、排序、移除） */
function clipFxSections(clip: Clip, modules: Module[], local: number): Section[] {
  const S = useStore.getState();
  const list = (clip.effects ?? []).filter((f) => !f.base);
  return list.flatMap((f, i) => {
    const mod = modules.find((m) => m.id === f.moduleId);
    const off = f.enabled === false;
    const fresh = () => useStore.getState().clips.find((c) => c.id === clip.id)?.effects?.find((x) => x.id === f.id);
    const secs = effectSections(f, mod, local, (p) => S.updateClipFx(clip.id, f.id, p as Partial<ClipFx>), {
      idBase: `cfx.${f.id}`,
      fresh: () => useStore.getState().clips.find((c) => c.id === clip.id)?.effects?.find((x) => x.id === f.id),
      maskKey: cfxMaskKey(f.id),
      drawKey: cfxMaskKey(f.id),
      ch: (c) => cfxCh(f.id, c),
      compact: true,
      tracking: tracking(clip),
      owner: { kind: 'cfx', clipId: clip.id, id: f.id },
      sampleColor: mod?.id === 'fx-chromakey',
      dim: off,
      badge: <span className="kind k-fx cfx-badge">{$t('片段特效')} {i + 1}</span>,
      actions: (
        <>
          <button className="ec-icon" title={off ? $t('開啟這個特效') : $t('暫時關閉這個特效')} onClick={() => S.updateClipFx(clip.id, f.id, { enabled: off })}>
            {off ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
          <button className="ec-icon" title={$t('往上移（先套用）')} disabled={i === 0} onClick={() => S.moveClipFx(clip.id, f.id, -1)}><ChevronUp size={13} /></button>
          <button className="ec-icon" title={$t('往下移（後套用）')} disabled={i === list.length - 1} onClick={() => S.moveClipFx(clip.id, f.id, 1)}><ChevronDown size={13} /></button>
          <button className="ec-icon danger" title={$t('移除這個特效')} onClick={() => S.removeClipFx(clip.id, f.id)}><Trash2 size={13} /></button>
        </>
      ),
    });
    secs[0].timing = {
      id: `${clip.id}:${f.id}`,
      get: () => fresh()?.timing,
      set: (v) => useStore.getState().updateClipFx(clip.id, f.id, { timing: v }),
      start: clip.start,
      defD: mod ? parseDuration(mod.code, 0.5) : 0.5,
      len: clip.duration,
    };
    return secs;
  });
}

/** 「加入片段特效」/「加入片段遮罩」：打開挑選視窗（跟特效 / 遮罩分頁同一套素材庫） */
function AddClipFx({ clipId }: { clipId: string }) {
  return (
    <div className="ec-row add-cfx-row">
      <div className="ec-left ec-plain">
        <div className="btn-row cfx-add-row">
          <button
            className="btn small-h"
            title={$t('從特效庫挑一個特效，套用在這個片段上')}
            onClick={(e) => openPicker(e.currentTarget, $t('加入片段特效'), (close) => <ModuleLibrary kind="effect" onPick={(id) => { useStore.getState().addClipFx(clipId, id); close(); }} />)}
          >
            <Sparkles size={12} /> {$t('加入片段特效…')}
          </button>
          <button
            className="btn small-h"
            title={$t('加入片段遮罩：只保留遮罩範圍內的畫面')}
            onClick={(e) => openPicker(e.currentTarget, $t('加入片段遮罩'), (close) => <MaskLibrary onPick={(sh) => { close(); addClipMask(clipId, sh); }} />)}
          >
            <SquareDashed size={12} /> {$t('加入片段遮罩…')}
          </button>
        </div>
      </div>
      <div className="ec-right ec-dim" />
    </div>
  );
}

/** 把特效方塊（主特效 + 疊加 + 觸發 + 遮罩、長度）存成「我的組合」 */
async function saveFxCombo(fxId: string) {
  const f = effectById(fxId);
  if (!f) return;
  const name = await promptDialog({ title: $t('存成組合'), value: itemName('effect', f, [], useStore.getState().modules) });
  if (!name?.trim()) return;
  const { id: _id, start: _s, trackId: _t, group: _g, name: _n, ...rest } = structuredClone(f);
  const P = usePrefs.getState();
  P.set({ fxCombos: [...P.fxCombos, { id: COMBO_PREFIX + uid(), name: name.trim(), fx: rest }] });
  toast($t('已存成組合'));
}

/** 特效方塊裡疊加的特效（跟片段特效一樣：開關、上下移、移除） */
function stackSections(fx: FxItem, modules: Module[], local: number): Section[] {
  const list = fx.stack ?? [];
  const setList = (l: ClipFx[]) => updateEffectById(fx.id, { stack: l.length ? l : undefined });
  const cur = () => effectById(fx.id)?.stack ?? [];
  const move = (sid: string, dir: -1 | 1) => {
    const l = [...cur()];
    const i = l.findIndex((x) => x.id === sid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    setList(l);
  };
  return list.flatMap((f, i) => {
    const mod = modules.find((m) => m.id === f.moduleId);
    const off = f.enabled === false;
    return effectSections(f, mod, local, (p) => updateStackFx(fx.id, f.id, p as Partial<ClipFx>), {
      tracking: true,
      idBase: `sfx.${f.id}`,
      fresh: () => cur().find((x) => x.id === f.id),
      ch: (c) => cfxCh(f.id, c),
      compact: true,
      dim: off,
      badge: <span className="kind k-fx cfx-badge">{$t('疊加')} {i + 1}</span>,
      onFork: (nid) => updateStackFx(fx.id, f.id, { moduleId: nid }),
      actions: (
        <>
          <button className="ec-icon" title={off ? $t('開啟這個特效') : $t('暫時關閉這個特效')} onClick={() => updateStackFx(fx.id, f.id, { enabled: off ? undefined : false })}>
            {off ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
          <button className="ec-icon" title={$t('往上移（先套用）')} disabled={i === 0} onClick={() => move(f.id, -1)}><ChevronUp size={13} /></button>
          <button className="ec-icon" title={$t('往下移（後套用）')} disabled={i === list.length - 1} onClick={() => move(f.id, 1)}><ChevronDown size={13} /></button>
          <button className="ec-icon danger" title={$t('移除這個特效')} onClick={() => setList(cur().filter((x) => x.id !== f.id))}><Trash2 size={13} /></button>
        </>
      ),
    });
  });
}

/** 特效方塊：「加入特效…」疊加到這個方塊上 */
function AddStackFx({ fxId }: { fxId: string }) {
  const add = (moduleId: string) => {
    const f = effectById(fxId);
    if (f) updateEffectById(fxId, { stack: [...(f.stack ?? []), { id: uid(), moduleId, params: {} }] });
  };
  return (
    <div className="ec-row add-cfx-row">
      <div className="ec-left ec-plain">
        <div className="btn-row cfx-add-row">
          <button
            className="btn small-h"
            title={$t('從特效庫挑一個特效，疊加在這個方塊上')}
            onClick={(e) => openPicker(e.currentTarget, $t('加入特效'), (close) => <ModuleLibrary kind="effect" onPick={(id) => { add(id); close(); }} />)}
          >
            <Sparkles size={12} /> {$t('加入特效…')}
          </button>
        </div>
      </div>
      <div className="ec-right ec-dim" />
    </div>
  );
}

/** 特效軌方塊（含疊加的特效）有沒有可以跟隨目標的 point 參數 */
function blockFollowable(fx: FxItem): boolean {
  const mods = useStore.getState().modules;
  return [fx, ...(fx.stack ?? [])].some((f) => {
    const m = mods.find((x) => x.id === f.moduleId);
    return !!m && parseParams(m.code).some((d) => d.type === 'point' && !d.fit && (d.follow || f.follow?.[d.name]));
  });
}

/**
 * 特效軌方塊：跟隨目標要看哪一條影片軌（自動 = 下面最上層有追蹤的片段）。
 * 有可以跟隨的參數就一直顯示（不管底下現在有沒有開了追蹤的片段，沒有就只是沒效果）。
 */
function subjectFromRows(fx: FxItem): { label: string; node: React.ReactNode }[] {
  if (!blockFollowable(fx)) return [];
  const s = useStore.getState();
  const lv = fxLevel(s.tracks, trackIndex(s.tracks, 'fx', fx.trackId));
  const set = (v: string) => updateEffectById(fx.id, { subjectFrom: v === '' ? undefined : Number(v) });
  return [{
    label: $t('追蹤軌道'),
    node: (
      <select className="select" value={fx.subjectFrom ?? ''} onChange={(e) => set(e.target.value)}>
        <option value="">{$t('自動')}</option>
        {s.tracks.video.slice(0, lv).map((_, i) => <option key={i} value={i}>{$t('影片 {0}', i + 1)}</option>).reverse()}
      </select>
    ),
  }];
}

/** 「每個剪接點」看哪幾條影片軌：沒設定 = 這條特效軌下面的全部 */
function CutTrackPick({ fx }: { fx: FxItem }) {
  const tracks = useStore((s) => s.tracks);
  const on = cutTracks(fx, tracks);
  const toggle = (i: number) => {
    const next = on.includes(i) ? on.filter((x) => x !== i) : [...on, i].sort((a, b) => a - b);
    updateEffectById(fx.id, { trigger: { kind: 'cut', tracks: next } });
  };
  return (
    <SegToggles className="cut-tracks" items={tracks.video.map((_, i) => ({ key: String(i), v: on.includes(i), on: () => toggle(i), label: i + 1, title: $t('影片 {0}', i + 1) }))} />
  );
}

/** 轉場方塊：範圍內選定影片軌的每個剪接點自動套用這個轉場（片段自己有轉場的優先） */
function TransitionBlockInspector({ fx }: { fx: FxItem }) {
  const mod = useStore((s) => s.modules.find((m) => m.id === fx.moduleId));
  const { updateEffect } = useStore.getState();
  const defs = mod ? parseParams(mod.code) : [];
  const upd = (p: Partial<FxItem>) => updateEffect(fx.id, p);
  return (
    <PlainControls
      title={<Title kind="k-tr" label={$t('轉場方塊')} name={itemName('effect', fx, [], useStore.getState().modules)} onRename={(n) => useStore.getState().renameItem('effect', fx.id, n)} />}
      rows={[
        ...infoRows(fx, undefined, (v) => upd({ duration: Math.max(0.05, Math.min(v, maxDurFor('effect', fx))) })),
        { label: $t('影片軌'), node: <CutTrackPick fx={fx} /> },
        { label: $t('轉場'), node: <ModuleSelect kind="transition" value={fx.moduleId} onChange={(m) => m && upd({ moduleId: m, params: {} })} /> },
        { label: $t('長度'), node: <DragNumber variant="text" value={fx.trDur ?? 0.4} min={0.05} max={10} step={0.01} suffix="s" def={0.4} onChange={(v) => upd({ trDur: v })} /> },
        ...paramRows(defs, fx.params, (p) => upd({ params: p })),
      ]}
      titleMenu={() => fxTitleMenu({ kind: 'fx', id: fx.id })}
      footer={mod && <ModuleCode module={mod} onFork={(nid) => upd({ moduleId: nid })} />}
    />
  );
}

/** 觸發方式的選項（值 = select 的 value） */
const TRIGGERS: { v: string; label: () => string; trigger?: FxTrigger }[] = [
  { v: 'once', label: () => $t('整段一次') },
  { v: 'b0.5', label: () => $t('每半拍'), trigger: { kind: 'beat', every: 0.5 } },
  { v: 'b1', label: () => $t('每拍'), trigger: { kind: 'beat', every: 1 } },
  { v: 'b2', label: () => $t('每 2 拍'), trigger: { kind: 'beat', every: 2 } },
  { v: 'b4', label: () => $t('每小節'), trigger: { kind: 'beat', every: 4 } },
  { v: 'cut', label: () => $t('每個剪接點'), trigger: { kind: 'cut' } },
  { v: 'hits', label: () => $t('手動') },
];
const triggerValue = (t?: FxTrigger) => (!t ? 'once' : t.kind === 'beat' ? `b${t.every}` : t.kind);

/** 切到「手動」：目前的觸發點展開成方塊（機率、延伸已經算進去，不留） */
function toManualTrigger(fx: FxItem, mod: Module | undefined): FxTrigger {
  const s = useStore.getState();
  const tr = fx.trigger;
  const pts = !tr || tr.kind === 'hits' ? [] : tr.kind === 'cut' ? cutPoints(s.clips, cutTracks(fx, s.tracks), s.tracks) : triggerBeats(tr.every);
  const hitLen = mod && isHitFx(mod) ? parseDuration(mod.code, 0.5) : 0;
  const { chance: _c, extend: _e, ...opts } = triggerOpts(tr);
  if (opts.scatter === undefined) delete opts.seed;
  return { kind: 'hits', hits: manualHits(tr, pts, fx.start, fx.duration, hitLen), ...opts };
}

export function EffectInspector({ id }: { id: string }) {
  // 主時間軸的特效，或自動剪輯那一版裡的（編排的特效方塊）
  const main = useStore((s) => s.effects.find((e) => e.id === id));
  const inTake = useAutoEdit((s) => main ? undefined : s.takes.find((t) => t.effects.some((x) => x.id === id))?.effects.find((x) => x.id === id));
  useStore((s) => s.clips); // 那一版在主時間軸的位置變了：播放頭換算跟著變
  const fx = main ?? inTake;
  const mod = useStore((s) => s.modules.find((m) => m.id === fx?.moduleId));
  const modules = useStore((s) => s.modules);
  const time = useSession((s) => s.time) - effectOffset(id);
  if (!fx) return null;
  if (mod?.kind === 'transition') return <TransitionBlockInspector fx={fx} />;
  if (fx.kind === 'remap' && fx.remap) return <RemapBlockInspector fx={fx} />;
  const updateEffect = updateEffectById;
  // 那一版裡的特效是巢狀畫的，預覽上的座標對不上：不提供在預覽中畫遮罩 / 拖控制點
  const nested = effectInTake(id);
  const host = fxHost(fx.id)!;
  const local = Math.min(fx.duration, Math.max(0, time - fx.start));
  const owner: FxOwner = { kind: 'fx', id };
  const sections: Section[] = [
    { id: 'info', title: $t('資訊'), rows: infoRows(fx, undefined, (v) => updateEffect(id, { duration: Math.max(0.05, Math.min(v, maxDurFor('effect', fx))) })) },
    {
      id: 'trigger',
      title: $t('觸發'),
      rows: [
        {
          label: $t('重新播放'),
          node: (
            <select className="select" value={triggerValue(fx.trigger)} onChange={(e) => {
              if (e.target.value === 'hits') return updateEffect(id, { trigger: toManualTrigger(fx, mod) });
              const next = TRIGGERS.find((x) => x.v === e.target.value)?.trigger;
              updateEffect(id, { trigger: next && { ...next, ...triggerOpts(fx.trigger) } });
            }}>
              {TRIGGERS.map((x) => <option key={x.v} value={x.v}>{x.label()}</option>)}
            </select>
          ),
        },
        ...(fx.trigger?.kind === 'cut' ? [{ label: $t('影片軌'), node: <CutTrackPick fx={fx} /> }] : []),
        ...(fx.trigger && fx.trigger.kind !== 'hits' ? [{
          label: $t('機率'),
          node: <DragNumber value={Math.round((fx.trigger.chance ?? 1) * 100)} min={0} max={100} step={5} decimals={0} suffix="%"
            onChange={(v) => {
              const tr = fx.trigger!;
              const chance = Math.min(1, Math.max(0, v / 100));
              // 100% = 拿掉機率；第一次設機率時給一個 seed（之後固定，挑中的拍子不會一直變；隨機位置也用它）
              const { chance: _c, seed: _s, ...rest } = tr;
              const seed = tr.seed ?? newSeed();
              updateEffect(id, { trigger: chance >= 1 ? (tr.scatter !== undefined ? { ...rest, seed } : rest) : { ...rest, chance, seed } });
            }} />,
        }] : []),
        ...(fx.trigger && fx.trigger.kind !== 'hits' && mod && isHitFx(mod) ? [{
          label: $t('延伸到下次觸發'),
          node: <Switch v={!!fx.trigger.extend} on={(v) => {
            const { extend: _e, ...rest } = fx.trigger!;
            updateEffect(id, { trigger: v ? { ...rest, extend: true } : rest });
          }} />,
        }] : []),
        ...(fx.trigger && [fx.moduleId, ...(fx.stack ?? []).map((x) => x.moduleId)].some((mid) => { const m = modules.find((x) => x.id === mid); return !!m && canFollow(m); }) ? [{
          label: $t('隨機位置'),
          node: <Switch v={fx.trigger.scatter !== undefined} on={(v) => {
            const { scatter: _s, ...rest } = fx.trigger!;
            // 沒有機率時 seed 只給隨機位置用，關掉就拿掉
            const { seed: _seed, ...noSeed } = rest;
            updateEffect(id, { trigger: v ? { ...rest, scatter: 0.2, seed: rest.seed ?? newSeed() } : rest.chance !== undefined ? rest : noSeed });
          }} />,
        }] : []),
        ...(fx.trigger?.scatter !== undefined ? [{
          label: $t('邊距'),
          node: <DragNumber value={fx.trigger.scatter} min={0} max={0.45} step={0.01} decimals={2} def={0.2}
            onChange={(v) => updateEffect(id, { trigger: { ...fx.trigger!, scatter: Math.min(0.45, Math.max(0, v)) } })} />,
        }] : []),
      ],
      onReset: () => updateEffect(id, { trigger: undefined }),
      timing: fx.trigger?.kind === 'hits' ? {
        id: `fx:${fx.id}`,
        fixed: true,
        get: () => {
          const tr = effectById(id)?.trigger;
          return tr?.kind === 'hits' ? { kind: 'hits', hits: tr.hits } : undefined;
        },
        set: (v) => {
          const tr = effectById(id)?.trigger;
          if (tr?.kind === 'hits' && v?.kind === 'hits') updateEffect(id, { trigger: { ...tr, hits: v.hits } });
        },
        start: fx.start,
        defD: mod ? parseDuration(mod.code, 0.5) : 0.5,
        len: fx.duration,
      } : undefined,
    },
    ...effectSections(fx, mod, local, (p) => updateEffect(id, p as Partial<FxItem>), { idBase: 'fx', drawKey: nested ? undefined : `fx:${fx.id}`, fresh: () => effectById(id), owner, tracking: !nested, topRows: subjectFromRows(fx) }),
    ...stackSections(fx, modules, local),
  ];
  return (
    <EffectControls
      host={host}
      sections={sections}
      extra={<AddStackFx fxId={id} />}
      titleMenu={() => [...fxTitleMenu(owner), { separator: true }, { label: $t('存成組合…'), action: () => saveFxCombo(id) }]}
      title={
        <Title
          kind="k-fx"
          label={$t('特效')}
          name={itemName('effect', fx, [], useStore.getState().modules)}
          onRename={(n) => useStore.getState().renameItem('effect', fx.id, n)}
          tag={!!fx.stack?.length && <span className="kind k-fx kind-count" title={$t('另外疊加 {0} 個特效', fx.stack.length)}><Layers size={10} /> +{fx.stack.length}</span>}
        />
      }
    />
  );
}

function RemapBlockInspector({ fx }: { fx: FxItem }) {
  const modules = useStore((s) => s.modules);
  const time = useSession((s) => s.time) - effectOffset(fx.id);
  const remap = fx.remap!;
  const host = fxHost(fx.id)!;
  const mod = modules.find((m) => m.id === remap.moduleId);
  const local = Math.min(fx.duration, Math.max(0, time - fx.start));
  const span = { start: fx.start, duration: fx.duration, remap };
  const setRemap = (next: Clip['remap']) => updateEffectById(fx.id, { moduleId: next.moduleId === 'remap-beat' ? beatModuleId(next.beat!.variant) : next.moduleId, remap: next, params: next.params });
  const beat = remap.beat;
  const sections: Section[] = [
    { id: 'info', title: $t('資訊'), rows: infoRows(fx, undefined, (v) => updateEffectById(fx.id, { duration: Math.max(0.05, Math.min(v, maxDurFor('effect', fx))) })) },
    { id: 'speed', title: $t('變速'),
      ...(remap.moduleId === CURVE_ID ? { channels: [curveChannel(makeClip({ mediaId: '', start: fx.start, duration: fx.duration, remap }), undefined, local)] } : {}),
      rows: [
        { label: $t('模式'), node: <RemapPick remap={remap} onPick={(id) => setRemap(remapFor(makeClip({ mediaId: '', start: fx.start, duration: fx.duration, remap }), id, modules))} /> },
        ...(beat ? [
          { label: $t('強度'), node: <DragNumber value={Math.round(beat.intensity * 100)} min={0} max={100} step={1} suffix="%" def={50} onChange={(v) => setRemap({ ...remap, beat: { ...beat, intensity: v / 100 } })} /> },
          { label: '', node: <button className="btn" onClick={() => setRemap(alignBeatRemap(span))}>{$t('對齊節拍')}</button> },
          { label: '', node: <button className="btn" onClick={() => setRemap(bakeBeatRemap(span))}>{$t('轉成曲線')}</button> },
          ...(!beatRemapAligned(span) ? [{ label: '', node: <span className="muted small">{$t('未對齊節拍')}</span> }] : []),
        ] : mod && remap.moduleId !== CURVE_ID ? paramRows(parseParams(mod.code), remap.params, (params) => setRemap({ ...remap, params })) : []),
      ] },
  ];
  return <EffectControls host={host} sections={sections} title={<Title kind="k-fx" label={$t('變速')} name={fx.name ?? (mod ? displayName(mod.name) : '')} onRename={(n) => useStore.getState().renameItem('effect', fx.id, n)} />} />;
}

/** 沒有時間軸的屬性列表（轉場、音訊） */
type PlainRow = { label: string; node: React.ReactNode; menu?: MenuItem[] };

/** more：次要資訊，收在可展開的區塊裡（預設收起） */
function PlainControls({ title, rows, more, footer, titleMenu }: { title: React.ReactNode; rows: PlainRow[]; more?: { title: string; rows: PlainRow[] }; footer?: React.ReactNode; titleMenu?: () => MenuItem[] }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const ctx = (get: MenuItem[] | (() => MenuItem[]) | undefined) => (e: React.MouseEvent) => {
    const items = typeof get === 'function' ? get() : get;
    if (!items?.length) return;
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, items);
  };
  const row = (r: PlainRow, i: number) => (
    <div key={r.label + i} className="ec-row">
      <div className="ec-left ec-plain" onContextMenu={ctx(r.menu)}><span className="ec-label" title={r.label}>{r.label}</span><div className="ec-node">{r.node}</div></div>
    </div>
  );
  return (
    <div className="ec plain">
      <div className="ec-row ec-header" onContextMenu={ctx(titleMenu)}><div className="ec-left">{title}</div></div>
      {rows.map(row)}
      {more && more.rows.length > 0 && (
        <>
          <div className="ec-row ec-section">
            <div className="ec-left" onClick={() => setMoreOpen(!moreOpen)}>
              <span className="twirl">{moreOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
              <span className="ec-sec-title">{more.title}</span>
            </div>
          </div>
          {moreOpen && more.rows.map(row)}
        </>
      )}
      {footer && <div className="ec-footer">{footer}</div>}
    </div>
  );
}

/** 轉場的跟隨目標：開關（跟隨中不顯示位置）、跟前一段或後一段 */
function trFollowRows(defs: ParamDef[], tr: TransitionRef, upd: (p: Partial<TransitionRef>) => void, prev: Clip | undefined, clip: Clip, side: TrSide) {
  if (!(tracking(clip) || tracking(prev))) return [];
  const followable = defs.filter((d) => d.type === 'point' && !d.fit && (d.follow || tr.follow?.[d.name]));
  return followable.flatMap((d) => {
    const cur = followOf(d, tr.follow);
    const put = (f: Follow | null) => upd({ follow: { ...(tr.follow ?? {}), [d.name]: f } });
    const rows: { label: string; node: React.ReactNode }[] = [{
      label: followable.length > 1 ? `${$t('跟隨目標')} · ${$t(d.label)}` : $t('跟隨目標'),
      node: <FollowSwitch on={!!cur} set={(v) => put(v ? { ...(tr.follow?.[d.name] ?? {}) } : null)} reset={followReset(d, tr.follow)} apply={(m) => upd({ follow: m })} />,
    }];
    // 轉入才有前後兩段可以選
    if (cur && side === 'in' && prev) {
      rows.push({
        label: $t('跟隨'),
        node: (
          <select className="select" value={cur.side ?? 'from'} onChange={(e) => put({ ...cur, side: e.target.value as 'from' | 'to' })}>
            <option value="from">{$t('前一段')}</option>
            <option value="to">{$t('後一段')}</option>
          </select>
        ),
      });
    }
    return rows;
  });
}

function TransitionInspector({ selId }: { selId: string }) {
  const { clipId, side } = parseTrSel(selId);
  const clip = useStore((s) => s.clips.find((c) => c.id === clipId));
  const clips = useStore((s) => s.clips);
  const tr = side === 'out' ? clip?.transitionOut : clip?.transitionIn;
  const mod = useStore((s) => s.modules.find((m) => m.id === tr?.moduleId));
  if (!clip || !tr) return null;
  const { updateTransition, setTransition, applyTransitions } = useStore.getState();
  const sorted = sortClips(clips.filter((c) => c.trackId === clip.trackId));
  const i = sorted.findIndex((c) => c.id === clipId);
  const w = transitionWindow(sorted[i - 1], clip, side, sorted[i + 1]);
  const maxD = w?.max ?? clip.duration;
  const defs = mod ? parseParams(mod.code) : [];
  // 跟隨目標：轉入的前一段 = 同軌前一個片段、後一段 = 這個片段；轉出只有這個片段
  const prevClip = side === 'out' ? undefined : sorted[i - 1];
  const trTracking = tracking(clip) || tracking(prevClip);
  const upd = (p: Partial<TransitionRef>) => updateTransition(clipId, p, side);
  const apply = (scope: TrScope) => toast($t('已套用到 {0} 個位置', applyTransitions(Math.max(0, trackIndex(useStore.getState().tracks, 'video', clip.trackId)), scope, tr)));
  /** 同一條軌道上已經有的轉場，全部改成跟這個一樣 */
  const syncAll = () => {
    const st = useStore.getState();
    let n = 0;
    const clipsNew = st.clips.map((c) => {
      if (c.trackId !== clip.trackId) return c;
      const p: Partial<Clip> = {};
      if (c.transitionIn) p.transitionIn = { ...tr, params: { ...tr.params } };
      if (c.transitionOut) p.transitionOut = { ...tr, params: { ...tr.params } };
      n += Object.keys(p).length;
      return Object.keys(p).length ? { ...c, ...p } : c;
    });
    useStore.setState({ clips: clipsNew });
    toast($t('已更新 {0} 個轉場', n));
  };
  return (
    <>
      {!w && <div className="warn" style={{ margin: 8 }}>{$t('轉出不會生效')}</div>}
      <PlainControls
        title={<><Title kind="k-tr" label={side === 'out' ? $t('轉出') : $t('轉場')} name={mod ? displayName(mod.name) : ''} /><button className="link danger" onClick={() => setTransition(clipId, null, side)}>{$t('移除')}</button></>}
        rows={[
          { label: $t('轉場'), node: <ModuleSelect kind="transition" value={tr.moduleId} onChange={(m) => setTransition(clipId, m, side)} /> },
          { label: $t('長度'), menu: trPropMenu(clipId, side, 'duration'), node: <DragNumber variant="text" value={Math.min(tr.duration, maxD)} min={0.05} max={maxD} step={0.01} suffix="s" def={0.4} menu={trPropMenu(clipId, side, 'duration')} onChange={(v) => upd({ duration: v })} /> },
          ...trFollowRows(defs, tr, upd, prevClip, clip, side),
          ...paramRows(defs, tr.params, (p) => upd({ params: p }), false, (d) => [...(trTracking ? followMenu(d, tr.follow, (m) => upd({ follow: m })) : []), ...trPropMenu(clipId, side, { param: d.name })]).filter((_, k) =>
            !(trTracking && (followOf(defs[k], tr.follow) || fitOf(defs[k], defs, tr.follow))),
          ),
        ]}
        titleMenu={() => [
          { label: $t('複製轉場'), action: () => copyTransition(selId) },
          { label: $t('貼上轉場'), action: hasTransitionClipboard() ? () => pasteTransition() : undefined },
          { separator: true },
          {
            label: $t('套用到同軌'),
            submenu: [
              { label: $t('剪接點'), action: () => apply('cuts') },
              { label: $t('開頭'), action: () => apply('heads') },
              { label: $t('結尾'), action: () => apply('tails') },
              { separator: true },
              { label: $t('同步現有'), action: syncAll },
            ],
          },
        ]}
        footer={mod && <ModuleCode module={mod} onFork={(nid) => upd({ moduleId: nid })} />}
      />
    </>
  );
}

type AudioChannel = 'volume' | 'pan' | 'volL' | 'volR';
const AUDIO_CHANNELS: AudioChannel[] = ['volume', 'pan', 'volL', 'volR'];

/** 素材的聲道數（解碼好才知道；還沒好先當立體聲） */
function useSourceChannels(url: string | undefined) {
  const [n, setN] = useState(2);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void getAudioBuffer(url).then((b) => { if (alive && b) setN(b.numberOfChannels); });
    return () => { alive = false; };
  }, [url]);
  return n;
}

function updateAudioInput(id: string, patch: Partial<AudioClip>) {
  const s = useStore.getState();
  if (s.clips.some((c) => c.id === id && c.audio)) s.updateClipAudio(id, patch);
  else s.updateAudio(id, patch);
}

function audioHost(id: string): Host | null {
  const a = audioInputOf(useStore.getState(), id);
  if (!a) return null;
  return {
    owner: `audio:${id}`, start: a.start, duration: a.duration,
    setKeys(ch, list, base) {
      const cur = audioInputOf(useStore.getState(), id);
      if (!cur) return;
      if (ch.startsWith('afx:')) {
        const [, fxId, param] = ch.split(':');
        const fx = cur.fx?.find((f) => f.id === fxId);
        if (!fx) return;
        const keys = { ...fx.keys };
        if (list?.length) keys[param] = sortKeys(list); else delete keys[param];
        useStore.getState().updateAudioFx(id, fxId, { keys, ...(base === undefined ? {} : { params: { ...fx.params, [param]: base } }) });
        return;
      }
      if (!AUDIO_CHANNELS.includes(ch as AudioChannel)) return;
      const keys = { ...cur.keys };
      if (list?.length) keys[ch as AudioChannel] = sortKeys(list);
      else delete keys[ch as AudioChannel];
      updateAudioInput(id, { keys, ...(!list?.length && base !== undefined ? { [ch]: base } : {}) });
    },
    setBase(ch, v) {
      if (ch.startsWith('afx:')) {
        const [, fxId, param] = ch.split(':');
        const fx = audioInputOf(useStore.getState(), id)?.fx?.find((f) => f.id === fxId);
        if (fx) useStore.getState().updateAudioFx(id, fxId, { params: { ...fx.params, [param]: v } });
        return;
      }
      if (AUDIO_CHANNELS.includes(ch as AudioChannel)) updateAudioInput(id, { [ch]: v });
    },
  };
}

registerHostKind('audio', {
  host: audioHost,
  keys: (id, ch) => {
    const a = audioInputOf(useStore.getState(), id);
    const [, fxId, param] = ch.split(':');
    const list = ch.startsWith('afx:') ? a?.fx?.find((f) => f.id === fxId)?.keys?.[param] ?? [] : a?.keys?.[ch as AudioChannel] ?? [];
    return list;
  },
  all: (id) => {
    const a = audioInputOf(useStore.getState(), id);
    return [...AUDIO_CHANNELS.flatMap((ch) => (a?.keys?.[ch] ?? []).map((k) => ({ ch, id: k.id }))), ...(a?.fx ?? []).flatMap((f) => Object.entries(f.keys ?? {}).flatMap(([param, keys]) => keys.map((k) => ({ ch: `afx:${f.id}:${param}`, id: k.id }))))];
  },
});

/** Open the shared audio editor for a clip or an audio track item. */
function openAudioEditor(audioId: string) {
  closeEditorWindow();
  useStore.getState().select({ type: useStore.getState().clips.some((c) => c.id === audioId) ? 'clip' : 'audio', id: audioId });
  openEditorWindow();
  useClipAudioEdit.setState({ id: audioId });
}

/** 音訊與影片連結原音共用欄位；關鍵影格一律由音訊 host 寫回音訊項目。 */
function audioFxSections(a: AudioClip, time = useSession.getState().time): Section[] {
  const local = Math.max(0, Math.min(a.duration, time - a.start));
  const S = useStore.getState();
  const add = <div className="ec-row add-cfx-row"><div className="ec-left ec-plain"><button className="btn small-h" onClick={(e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu(r.left, r.bottom, AUDIO_FX_TYPES.map((type) => ({ label: $t(AUDIO_EFFECTS[type].label), action: () => useStore.getState().addAudioFx(a.id, type) })));
  }}><Sparkles size={12} /> {$t('加入音訊特效…')}</button></div></div>;
  const sections: Section[] = [{ id: 'audio-fx', title: $t('音訊特效'), footer: add }];
  for (const [i, f] of (a.fx ?? []).entries()) {
    if (f.type === 'duck') continue;
    const def = AUDIO_EFFECTS[f.type];
    const fresh = () => audioInputOf(useStore.getState(), a.id)?.fx?.find((x) => x.id === f.id);
    const channels: Channel[] = Object.entries(def.params).map(([name, p]) => ({
      id: `afx:${f.id}:${name}`, label: $t(p.label), value: f.keys?.[name]?.length ? evalKeys(f.keys?.[name]!, local) : f.params[name] ?? p.def,
      keys: f.keys?.[name] ?? [], def: p.def, min: p.min, max: p.max, step: p.step, suffix: p.unit ? $t(p.unit) : undefined,
    }));
    const bpm = mediaBeats(useStore.getState().media.find((m) => m.id === a.mediaId))?.bpm;
    const beat = bpm ? 60 / bpm : 0.5;
    const echoRows = f.type === 'echo' ? [{ label: $t('拍'), node: <Seg value={[0.25, 0.5, 1].find((n) => Math.abs(f.params.time - beat * n) < 1e-3) ?? 0}
      opts={[{ v: 0.25, label: '1/4' }, { v: 0.5, label: '1/2' }, { v: 1, label: '1' }]}
      on={(n) => S.updateAudioFx(a.id, f.id, { params: { ...f.params, time: beat * n } })} /> }] : undefined;
    sections.push({ id: `audio-fx:${f.id}`, title: $t(def.label), channels, dim: f.enabled === false,
      rows: echoRows,
      actions: <>
        <button className="ec-icon" title={f.enabled === false ? $t('開啟這個特效') : $t('暫時關閉這個特效')} onClick={() => S.updateAudioFx(a.id, f.id, { enabled: f.enabled === false })}>{f.enabled === false ? <EyeOff size={13} /> : <Eye size={13} />}</button>
        <button className="ec-icon" title={$t('往上移（先套用）')} disabled={i === 0} onClick={() => S.moveAudioFx(a.id, f.id, -1)}><ChevronUp size={13} /></button>
        <button className="ec-icon" title={$t('往下移（後套用）')} disabled={i === (a.fx?.length ?? 0) - 1} onClick={() => S.moveAudioFx(a.id, f.id, 1)}><ChevronDown size={13} /></button>
        <button className="ec-icon danger" title={$t('移除這個特效')} onClick={() => S.removeAudioFx(a.id, f.id)}><Trash2 size={13} /></button>
      </>,
      timing: { id: `audio:${a.id}:${f.id}`, get: () => fresh()?.timing, set: (v) => useStore.getState().updateAudioFx(a.id, f.id, { timing: v }), start: a.start, defD: 0.5, len: a.duration },
    });
  }
  return sections;
}

function audioSoundSection(a: AudioClip, srcChannels: number, beats: boolean, linked = false, bpm?: number, time = useSession.getState().time): Section {
  const updateAudio = updateAudioInput;
  const editedNotes = a.regions?.filter((region) => hasNoteEdit(region)).length ?? 0;
  const st = useStore.getState(), owner = st.clips.find((c) => c.id === a.id);
  const pitchLocked = !!owner && followsPictureTiming(owner, new Map(st.modules.map((m) => [m.id, m])));
  const local = Math.max(0, Math.min(a.duration, time - a.start));
  const at = (ch: AudioChannel, base: number) => (a.keys?.[ch]?.length ? evalKeys(a.keys[ch]!, local) : base);
  const channels: Channel[] = [
    { id: 'volume', label: $t('音量'), value: at('volume', a.volume), keys: a.keys?.volume ?? [], def: 1, min: 0, max: 1, step: 0.01, display: 100, suffix: '%' },
    ...(twoChannelOut(a.channels, srcChannels)
      ? ([['volL', $t('左聲道'), a.volL], ['volR', $t('右聲道'), a.volR]] as const).map(([ch, label, v]): Channel => (
        { id: ch, label, value: at(ch, v ?? 1), keys: a.keys?.[ch] ?? [], def: 1, min: 0, max: 2, step: 0.01, display: 100, suffix: '%' }))
      : [{ id: 'pan', label: $t('平衡'), value: at('pan', a.pan ?? 0), keys: a.keys?.pan ?? [], def: 0, min: -1, max: 1, step: 0.01, display: 100 }]),
  ];
  return { id: 'sound', title: $t('聲音'), channels, rows: [
    { label: $t('靜音'), node: <Switch v={!!a.muted} on={(v) => updateAudio(a.id, { muted: v || undefined })} /> },
    { label: $t('音調'), node: <DragNumber variant="text" disabled={pitchLocked} value={a.pitch ?? 0} min={-24} max={24} step={0.1} suffix={$t('半音')} def={0} onChange={(v) => updateAudio(a.id, { pitch: v })} /> },
    ...(editedNotes ? [{ label: '', node: <button className="btn small-h" onClick={() => resetAudioNotes(a.id, 'all')}>{$t('重設音符（{0}）', editedNotes)}</button> }] : []),
    { label: $t('淡入'), node: <DragNumber variant="text" value={a.fadeIn} min={0} max={Math.min(10, a.duration)} step={0.01} suffix="s" def={0} onChange={(v) => updateAudio(a.id, { fadeIn: v })} /> },
    { label: $t('淡出'), node: <DragNumber variant="text" value={a.fadeOut} min={0} max={Math.min(10, a.duration)} step={0.01} suffix="s" def={0} onChange={(v) => updateAudio(a.id, { fadeOut: v })} /> },
    ...(!linked ? [{ label: $t('速率'), node: <DragNumber variant="text" value={a.rate ?? 1} min={0.1} max={4} step={0.01} suffix="×" def={1} onChange={(v) => { const duration = Math.min(a.duration * ((a.rate ?? 1) / v), maxDurFor('audio', a)); updateAudio(a.id, { rate: v, duration, keys: scaleKeyMap(a.keys, duration / a.duration), fx: scaleAudioFx(a.fx, duration / a.duration) }); }} /> }] : []),
    { label: $t('保持音調'), node: <PitchSwitch v={a.keepPitch !== false} on={(v) => updateAudio(a.id, { keepPitch: v })} /> },
    { label: $t('聲道'), node: <select className="select" value={a.channels ?? 'stereo'} onChange={(e) => {
      const v = e.target.value as NonNullable<typeof a.channels> | 'stereo';
      updateAudio(a.id, { channels: v === 'stereo' ? undefined : v });
    }}>
      <option value="stereo">{$t('立體聲')}</option>
      <option value="left">{$t('左')}</option>
      <option value="right">{$t('右')}</option>
      <option value="swap">{$t('左右交換')}</option>
      <option value="mono">{$t('單聲道')}</option>
    </select> },
    ...(beats ? [
      { label: $t('節拍格線'), node: <Switch v={a.beats !== false} on={(v) => updateAudio(a.id, { beats: v ? undefined : false })} /> },
      ...(a.beats !== false && bpm ? [{ label: 'BPM', node: <span className="muted">{bpm.toFixed(1)}</span> }] : []),
    ] : []),
    ...(linked && useClipAudioEdit.getState().id !== a.id ? [{ label: '', node: <button className="btn small-h" onClick={() => openAudioEditor(a.id)}><AudioLines size={12} /> {$t('編輯音訊')}</button> }] : []),
  ] };
}

function AudioInspector({ id }: { id: string }) {
  useBeatVersion();
  const a = useStore((s) => s.audios.find((c) => c.id === id));
  const media = useStore((s) => s.media.find((m) => m.id === a?.mediaId));
  const time = useSession((s) => s.time);
  const srcChannels = useSourceChannels(media && !media.missing ? media.url : undefined);
  if (!a) return null;
  const bpm = mediaBeats(media)?.bpm;
  return <EffectControls host={audioHost(id)!}
    title={<Title kind="k-audio" label={$t('音訊')} name={a.name ?? media?.name ?? $t('（素材遺失）')} onRename={(n) => useStore.getState().renameItem('audio', a.id, n)} />}
    sections={[{ id: 'info', title: $t('資訊'), rows: infoRows(a, media ?? undefined) }, audioSoundSection(a, srcChannels, true, false, bpm, time), ...audioFxSections(a, time)]}
  />;
}

function useMediaProbe(m: Media | undefined) {
  const key = m && !m.missing ? m.url : undefined;
  const [probe, setProbe] = useState<MediaProbe | null>(null);
  useEffect(() => {
    setProbe(null);
    if (!m || !key) return;
    let alive = true;
    probeMedia(m.id, key, m.name).then((p) => alive && setProbe(p));
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return probe;
}

/** 素材庫點開的素材：檔案資訊 + 素材預覽的入點 / 出點 */
function MediaInspector({ id }: { id: string }) {
  useBeatVersion();
  const m = useStore((s) => s.media.find((x) => x.id === id));
  const uses = useStore((s) => mediaUseCount({ clips: s.clips, audios: s.audios }, id));
  const p = useMediaProbe(m);
  if (!m) return null;
  const val = (v: React.ReactNode) => <span className="info-val">{v}</span>;
  const bpm = m.kind === 'audio' ? mediaBeats(m)?.bpm : undefined;
  const timed = m.kind !== 'image';
  return (
    <PlainControls
      title={<Title kind="k-media" label={$t('素材')} name={m.name} />}
      rows={[
        { label: $t('類型'), node: val(p ? `${KIND_LABEL[m.kind]} · ${p.format}` : KIND_LABEL[m.kind]) },
        ...(m.kind !== 'audio' && m.width && m.height ? [{ label: $t('解析度'), node: val(`${m.width}×${m.height}`) }] : []),
        ...(timed ? [{ label: $t('長度'), node: val(`${m.duration.toFixed(2)}s`) }] : []),
        ...(p?.fps ? [{ label: $t('影格率'), node: val(`${formatFps(p.fps)} fps`) }] : []),
        ...(m.kind === 'video' ? [{ label: $t('聲音'), node: val(m.hasAudio ? $t('有') : $t('無')) }] : []),
        ...(bpm ? [{ label: 'BPM', node: val(bpm.toFixed(1)) }] : []),
        ...(p ? [{ label: $t('檔案大小'), node: val(formatBytes(p.size)) }] : []),
        { label: $t('使用次數'), node: val(uses) },
      ]}
      more={{
        title: $t('詳細資訊'),
        rows: [
          ...(m.kind !== 'audio' && m.width && m.height ? [{ label: $t('長寬比'), node: val(aspectOf(m.width, m.height)) }] : []),
          ...(p?.videoCodec ? [{ label: $t('影片編碼'), node: val(p.videoCodec) }] : []),
          ...(p?.audioCodec ? [{ label: $t('音訊編碼'), node: val(p.audioCodec) }] : []),
          ...(p?.sampleRate ? [{ label: $t('取樣率'), node: val(`${+(p.sampleRate / 1000).toFixed(1)} kHz`) }] : []),
          ...(p?.channels ? [{ label: $t('聲道'), node: val(p.channels === 1 ? $t('單聲道') : p.channels === 2 ? $t('立體聲') : $t('{0} 聲道', p.channels)) }] : []),
          ...(p && timed && m.duration > 0 ? [{ label: $t('位元率'), node: val(formatBitrate((p.size * 8) / m.duration)) }] : []),
          ...(p?.created ? [{ label: $t('建立日期'), node: val(new Date(p.created).toLocaleString()) }] : []),
          ...(p?.modified ? [{ label: $t('修改日期'), node: val(new Date(p.modified).toLocaleString()) }] : []),
        ],
      }}
    />
  );
}

export type { Clip, FxItem };
