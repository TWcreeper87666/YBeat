import { useSession } from '../sessionStore';
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Dices, ImagePlus, Pencil, RotateCcw, Save, Trash2, Wand2, X } from 'lucide-react';
import { $t, displayName } from '../i18n';
import { useStore } from '../store';
import { useBeatVersion } from '../engine/beats';
import { categoryOf, CATEGORIES } from '../modules/categories';
import type { Module } from '../modules/builtin';
import { type Recipe, type RecipeId } from '../engine/autoEdit';
import { STYLE_IDS } from '../engine/autoEditStyles';
import { SPEED_NAMES, SPEED_VARIANTS } from '../engine/speedRamp';
import { deleteMyStyle, linkTemplateEntrances, mediaSetFootage, myStyleSettings, renameMyStyle, saveMyStyle, songFromTemplate, styleSettings, type StyleKey } from '../engine/autoEditSettings';
import { presample } from '../engine/mediaSampler';
import { aeFootage, aeSong, footage, generateAutoEdit, songSource, useAutoEdit, useAutoEditRun, type AutoEditSettings } from '../engine/autoEditApply';
import { trWeight } from '../engine/autoEditSettings';
import { Check, Seg, Switch } from './Toggle';
import { useAeView, type AeTab } from './AeZones';
import { CommitNumber } from './DragNumber';
import { AeRangeDialog, SegList, useAeFocus } from './AeSegments';
import { pausePreviews } from './SourcePanel';
import { AnimMediaPicker } from './AnimMediaPicker';
import { openPicker } from './Library';
import { editBoard, editZoneCells, useAeBoardEdit } from '../engine/aeBoardEdit';
import { currentZones, editZones, zoneBeat } from '../engine/autoEditApply';
import { applyTemplate, zoneTemplate } from '../engine/aeBlocks';
import { saveZoneStyle } from '../engine/autoEditSettings';
import { openMenu } from './uiStore';
import { openLeadDialog } from './LeadDialog';
import { useDrag, usePreviewFx } from './uiStore';
import { useDock } from './Dock';
import { applySettings } from '../engine/aeBoardEdit';

/** 面板上改設定：預覽先停（不然一邊播一邊改） */
const set = (p: Partial<AutoEditSettings>, mode?: 'fresh' | 'tr' | 'fx') => { pausePreviews(); applySettings(p, mode); };
const selectTemplate = (value: StyleKey) => {
  if (value === 'custom') return;
  const st = useAutoEdit.getState();
  const saved = st.myStyles.find((style) => `my:${style.id}` === value);
  set(saved ? myStyleSettings(saved) : styleSettings(value as RecipeId));
  const activeSong = useAutoEdit.getState().song;
  if (!activeSong) return;
  useAutoEdit.getState().set({ song: saved?.arrangement
    ? songFromTemplate(saved, activeSong)
    : linkTemplateEntrances(activeSong, currentZones().list, useAutoEdit.getState().popVariants, true) });
};
/** 改特效層 / 轉場權重 = 風格變「自訂」（數字照舊） */
const setCustom = (p: Partial<AutoEditSettings>) => {
  const st = useAutoEdit.getState();
  set({ ...p, recipe: 'custom', params: { ...st.params, id: 'custom' } }, 'peak' in p ? 'fresh' : 'trWeights' in p ? 'tr' : 'fx');
};

/** 加料的一項：標題 + 開關，打開才展開設定 */
function Addon({ title, count, right, on, children }: { title: string; count?: string; right: React.ReactNode; on: boolean; children: React.ReactNode }) {
  return (
    <div className={`ae-addon ${on ? '' : 'off'}`}>
      <div className="ae-addon-head"><span>{title}{count && <span className="ae-count">{count}</span>}</span>{right}</div>
      {on && <div className="ae-addon-body">{children}</div>}
    </div>
  );
}

/** 點轉場 / 特效的名稱：在預覽用示範畫面試看 */
export function previewModule(id: string) {
  useSession.getState().setPlaying(false);
  useDock.getState().activatePanel('preview');
  usePreviewFx.setState({ fx: { moduleId: id, t0: performance.now() }, text: null, anim: null });
}

/** 依分類分組（轉場 / 特效的分類 + 自訂） */
export function moduleGroups(kind: 'transition' | 'effect', list: Module[]) {
  return [
    ...CATEGORIES[kind].map((c) => ({ id: `${kind}:${c.id}`, label: c.label, items: list.filter((m) => categoryOf(m) === c.id) })),
    { id: `${kind}:custom`, label: $t('自訂'), items: list.filter((m) => categoryOf(m) === 'custom' || categoryOf(m) === 'other') },
  ].map((g) => ({ ...g, items: g.items.map((m) => ({ id: m.id, label: displayName(m.name) })) }));
}

/** 轉場權重（依分類收合）：0 = 不用、1 = 一般、3 = 常出現 */
export function WeightList({ groups, weight: w, setW, open, toggle, onPick, switchesOnly = false }: {
  groups: { id: string; label: string; items: { id: string; label: React.ReactNode }[] }[];
  weight: (id: string) => number; setW: (ids: string[], v: number) => void;
  open: Set<string>; toggle: (id: string) => void; onPick: (id: string) => void; switchesOnly?: boolean;
}) {
  return (
    <>
      {groups.filter((g) => g.items.length).map((g) => {
        const on = g.items.filter((i) => w(i.id) > 0).length;
        const isOpen = open.has(g.id);
        return (
          <React.Fragment key={g.id}>
            <div className="ec-row sub ae-group">
              <div className="ec-left ec-plain">
                <span className="twirl small" onClick={() => toggle(g.id)}>{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
                <span className="ec-label" onClick={() => toggle(g.id)}>{g.label}<span className="ae-count">{on}/{g.items.length}</span></span>
                <div className="ec-node"><Switch v={on > 0} on={(v) => setW(g.items.map((i) => i.id), v ? 1 : 0)} /></div>
              </div>
            </div>
            {isOpen && (
              <div className="ae-picks">
                {g.items.map((i) => (
                  <div key={i.id} className={'check' + (w(i.id) > 0 ? '' : ' ae-dim')}>
                    <button type="button" className="check-label ae-tr-jump" onClick={() => onPick(i.id)}>{i.label}</button>
                    {switchesOnly ? <Switch v={w(i.id) > 0} on={(v) => setW([i.id], v ? 1 : 0)} />
                      : <CommitNumber value={w(i.id)} min={0} max={3} step={0.5} decimals={1} suffix="×" onCommit={(v) => setW([i.id], Math.round(v * 2) / 2)} />}
                  </div>
                ))}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </>
  );
}

const styleName = (v: RecipeId) => ({
  calm: $t('穩'), rhythm: $t('節奏'), hype: $t('炸'), velocity: $t('速度感'), glitch: $t('故障'), flash: $t('閃光'), burst: $t('爆發'),
})[v];
// ───────────── 面板 ─────────────

export function AeFootagePanel({ setId = 'default' }: { setId?: string }) {
  const beatVersion = useBeatVersion();
  const st = useAutoEdit();
  const media = useStore((x) => x.media);
  const feet = useMemo(() => footage({ ...useStore.getState(), media }), [media]);
  const analyze = useAutoEdit((x) => x.analyze);
  const director = useAutoEdit((x) => x.director);
  const customSet = useAutoEdit((x) => setId === 'default' ? undefined : x.mediaSets?.find((s) => s.id === setId));
  const defaultSegs = useAutoEdit((x) => x.segs);
  const defaultPick = useAutoEdit((x) => x.pick);
  const segs = setId === 'default' ? defaultSegs : customSet?.segs ?? [];
  const pick = setId === 'default' ? defaultPick : customSet?.pick ?? 'list';
  const order = setId === 'default' ? st.order : customSet?.order ?? st.order;
  const setAnalyze = setId === 'default' ? st.analyze : customSet?.analyze ?? st.analyze;
  const setLead = setId === 'default' ? st.lead : customSet?.lead ?? null;
  const setMediaSet = (patch: { pick?: 'all' | 'list'; segs?: typeof segs; order?: typeof order; analyze?: boolean; lead?: typeof st.lead }) => {
    if (setId === 'default') set(patch);
    else set({ mediaSets: (useAutoEdit.getState().mediaSets ?? []).map((s) => (s.id === setId ? { ...s, ...patch } : s)) });
  };
  const using = useMemo(() => mediaSetFootage({ ...useStore.getState(), media }, { pick, segs }), [media, segs, pick]);
  useEffect(() => {
    if (setId !== 'default') return;
    const list = using.filter((m) => analyze || director);
    if (!list.length) return;
    let stop = false;
    const t = setTimeout(() => void presample(list, () => stop || useAutoEditRun.getState().running), 800);
    return () => { stop = true; clearTimeout(t); };
  }, [setId, using, analyze, director]);
  useBeatVersion();
  void beatVersion;
  const dropOver = useDrag((x) => x.drag?.target?.kind === 'autoEdit' && (!x.drag.target.setId || x.drag.target.setId === setId));
  const leadDropOver = useDrag((x) => x.drag?.target?.kind === 'aeLead' && (!x.drag.target.setId || x.drag.target.setId === setId));

  return (
    <div className={`auto-edit-panel ae-segs-drop ${dropOver ? 'drop-here' : ''}`} data-media-set-id={setId}>
      {setId === 'default' && <AeRangeDialog />}
      <div className="ae-cols">
        <div className="ae-col ae-side">
          <div className="ae-card">
            <div className="ae-card-head">
              <span>{pick === 'list' ? $t('{0} 段', segs.length) : $t('全部素材（{0}）', feet.length)}</span>
              <span className="ae-head-actions">
                {(pick === 'all' ? feet.length > 0 : segs.length > 0) && <button className="link" onClick={() => setMediaSet({ pick: 'list', segs: [] })}>{$t('全部移除')}</button>}
                {pick === 'list' && <button className="link" onClick={() => setMediaSet({ pick: 'all', segs: [] })}>{$t('用全部素材')}</button>}
              </span>
            </div>
            <div className="ae-line ae-order">
              <span className="ae-label">{$t('素材順序')}</span>
              <Seg value={order} on={(v) => setMediaSet({ order: v })} opts={[{ v: 'library', label: $t('清單順序') }, { v: 'shuffle', label: $t('隨機') }, { v: 'bag', label: $t('輪流') }]} />
            </div>
            <div className="ae-smart">
              <Check v={setAnalyze} on={(v) => setMediaSet({ analyze: v })} title={$t('依運動量、畫質、有沒有人、原本的剪接點挑片段')}>{$t('分析影片內容')}</Check>
              <div className="ae-lead-wrap"><span className="ae-label">{$t('主角')}</span>
                <div className={`ae-lead-card ae-lead-drop lib-thumb ${leadDropOver ? 'drop-here' : ''}`} role="button" tabIndex={0}
                  onClick={(e) => openPicker(e.currentTarget, $t('選擇素材'), (close) => <AnimMediaPicker onPick={(id) => { close(); openLeadDialog(id, setId); }} />)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.currentTarget.click(); }}>
                  {setLead ? <><img src={setLead.thumb} alt="" /><button className="ec-icon ae-lead-clear" title={$t('清除')} onClick={(e) => { e.stopPropagation(); setMediaSet({ lead: null }); }}><X size={15} /></button></>
                    : <span><ImagePlus size={26} />{$t('主角')}</span>}
                </div>
              </div>
              {setLead && <Check v={!setLead.mixed} on={(v) => { const { mixed: _, ...l } = setLead!; setMediaSet({ lead: v ? l : { ...l, mixed: true } }); }}>{$t('避開沒有主角的片段')}</Check>}
            </div>
            <SegList setId={setId} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function AeStylePanel({ compact = false }: { compact?: boolean }) {
  const beatVersion = useBeatVersion();
  const st = useAutoEdit();
  const media = useStore((x) => x.media);
  const segs = useAutoEdit((x) => x.segs);
  const pick = useAutoEdit((x) => x.pick);
  const using = useMemo(() => aeFootage({ ...useStore.getState(), media }, useAutoEdit.getState()), [media, segs, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const song = aeSong({ ...useStore.getState(), media }, st);
  const songSrc = useMemo(() => (song ? songSource({ ...useStore.getState(), media }, song) : null), [song?.mediaId, song?.a, song?.b, media, beatVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const [naming, setNaming] = useState<{ mode: 'save' | 'rename'; text: string } | null>(null);
  const mine = st.myStyles.find((x) => `my:${x.id}` === st.recipe);
  const run = useAutoEditRun();
  const canGo = !run.running && !!songSrc && using.length > 0;
  const board = useAeBoardEdit((s) => s.board);
  const hasTake = st.takes.some((t) => t.id === st.lastTake?.id);
  const reroll = (all = false) => {
    if (board && !useAutoEditRun.getState().running) void editBoard(board, all ? { all: true } : { cuts: true, shots: true, tr: true, fx: true });
  };

  if (compact) return <div className="aeb-toolbar-template">
    <span>{$t('模板')}</span>
    <select className="select" aria-label={$t('模板')} value={st.recipe} onChange={(e) => {
      selectTemplate(e.target.value as StyleKey);
    }}>
      {STYLE_IDS.map((v) => <option key={v} value={v}>{styleName(v)}</option>)}
      {st.myStyles.map((saved) => <option key={saved.id} value={`my:${saved.id}`}>{saved.name}</option>)}
      {st.recipe === 'custom' && <option value="custom">{$t('自訂')}</option>}
    </select>
    <button className="tbtn" title={$t('恢復預設')} onClick={() => { applySettings({}, 'fresh'); useAutoEdit.getState().resetStyle(); }}><RotateCcw size={13} /></button>
    <button className="tbtn" title={$t('另存模板')} onClick={() => setNaming({ mode: 'save', text: mine?.name ?? '' })}><Save size={13} /></button>
    {mine && <button className="tbtn" title={$t('重新命名')} onClick={() => setNaming({ mode: 'rename', text: mine.name })}><Pencil size={13} /></button>}
    {mine && <button className="tbtn" title={$t('刪除')} onClick={() => deleteMyStyle(mine.id)}><Trash2 size={13} /></button>}
    {naming && <input className="text-input" autoFocus value={naming.text} placeholder={$t('模板名稱')}
      onChange={(e) => setNaming({ ...naming, text: e.target.value })}
      onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null); if (e.key !== 'Enter') return;
        if (naming.mode === 'save') saveMyStyle(naming.text); else if (mine) renameMyStyle(mine.id, naming.text); setNaming(null); }}
      onBlur={() => setNaming(null)} />}
    {hasTake ? <>
      <button className="tbtn" disabled={run.running || !board} onClick={() => reroll()}><Dices size={13} />{$t('重抽自動')}</button>
      <button className="tbtn" disabled={run.running || !board} onClick={() => reroll(true)}>{$t('全部重抽')}</button>
    </> : <button className="tbtn" disabled={!canGo} onClick={() => void generateAutoEdit(false)}><Wand2 size={13} />{$t('產生')}</button>}
  </div>;

  return (
    <div className="auto-edit-panel">
      <div className="ae-bar">
        {hasTake ? <>
          <button className="btn primary ae-go" disabled={run.running || !board} onClick={() => reroll()}><Dices size={15} />{$t('重抽自動的')}</button>
          <button className="btn ae-go" disabled={run.running || !board} onClick={() => reroll(true)}><Dices size={15} />{$t('全部重抽')}</button>
        </> : <button className="btn primary ae-go" disabled={!canGo} onClick={() => void generateAutoEdit(false)}><Wand2 size={15} />{$t('產生')}</button>}
      </div>
      <div className="ae-cols">
        <div className="ae-col ae-side">
          <div className="ae-card ae-style-management">
            <div className="ae-card-head">
              <span>{$t('風格')}</span>
              <span className="ae-head-actions">
                <button className="ec-icon" title={$t('風格設回預設')} onClick={() => { applySettings({}, 'fresh'); useAutoEdit.getState().resetStyle(); }}><RotateCcw size={13} /></button>
                <button className="ec-icon" title={$t('另存風格')} onClick={() => setNaming({ mode: 'save', text: mine?.name ?? '' })}><Save size={13} /></button>
                {mine && <button className="ec-icon" title={$t('重新命名')} onClick={() => setNaming({ mode: 'rename', text: mine.name })}><Pencil size={13} /></button>}
                {mine && <button className="ec-icon" title={$t('刪除')} onClick={() => deleteMyStyle(mine.id)}><Trash2 size={13} /></button>}
              </span>
            </div>
            {naming && (
              <input className="text-input" autoFocus value={naming.text} placeholder={$t('風格名稱')}
                onChange={(e) => setNaming({ ...naming, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setNaming(null);
                  if (e.key !== 'Enter') return;
                  if (naming.mode === 'save') saveMyStyle(naming.text);
                  else if (mine) renameMyStyle(mine.id, naming.text);
                  setNaming(null);
                }}
                onBlur={() => setNaming(null)} />
            )}
            <Seg className="ae-style ae-grid4" value={st.recipe} on={(v: StyleKey) => {
              selectTemplate(v);
            }}
              opts={[
                ...STYLE_IDS.map((v) => ({ v: v as StyleKey, label: styleName(v) })),
                ...st.myStyles.map((m) => ({ v: `my:${m.id}` as StyleKey, label: m.name, title: m.name })),
                ...(st.recipe === 'custom' ? [{ v: 'custom' as StyleKey, label: $t('自訂') }] : []),
              ]} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function AutoEditPanel() {
  const beatVersion = useBeatVersion();
  const st = useAutoEdit();
  const media = useStore((x) => x.media);
  const modules = useStore((x) => x.modules);
  const feet = useMemo(() => footage({ ...useStore.getState(), media }), [media]);
  // 分頁開著就先在背景分析影片（匯入素材後按「產生」不用再等）
  const analyze = useAutoEdit((x) => x.analyze);
  const director = useAutoEdit((x) => x.director);
  const segs = useAutoEdit((x) => x.segs);
  const pick = useAutoEdit((x) => x.pick);
  const using = useMemo(() => aeFootage({ ...useStore.getState(), media }, useAutoEdit.getState()), [media, segs, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const list = using.filter((m) => analyze || director);
    if (!list.length) return;
    let stop = false;
    const t = setTimeout(() => void presample(list, () => stop || useAutoEditRun.getState().running), 800);
    return () => { stop = true; clearTimeout(t); };
  }, [using, analyze, director]);
  const song = aeSong({ ...useStore.getState(), media }, st);
  const songSrc = useMemo(() => (song ? songSource({ ...useStore.getState(), media }, song) : null), [song?.mediaId, song?.a, song?.b, media, beatVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // 轉場權重的分類預設收起
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const tab = useAeView((x) => x.tab);
  // 另存 / 改名自己的風格：名稱輸入框
  const [naming, setNaming] = useState<{ mode: 'save' | 'rename'; text: string } | null>(null);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // 從時間軸跳到素材清單：收起的話打開
  const aeFocus = useAeFocus((x) => x.n);
  useEffect(() => { if (aeFocus) useAeView.setState({ tab: 'feet' }); }, [aeFocus]);

  const p = st.params;
  const setParam = <K extends keyof Recipe>(k: K, v: Recipe[K]) => set({ recipe: 'custom', params: { ...p, [k]: v, id: 'custom' } },
    k === 'transitionRate' || k === 'sectionTransitionRate' || k === 'transitionBeats' ? 'tr' : 'fresh');
  const setLevel = (i: number, v: number) => { const b = [...p.beatsPerShot] as Recipe['beatsPerShot']; b[i] = v; setParam('beatsPerShot', b); };

  const trMods = modules.filter((m) => m.kind === 'transition');
  const trWeights = st.trWeights;
  const trOn = trMods.filter((m) => trWeight(trWeights, m.id) > 0).length;
  const allNone = (ids: string[]) => (
    <>
      <button className="link" onClick={() => setCustom({ trWeights: { ...trWeights, ...Object.fromEntries(ids.map((id) => [id, Math.max(1, trWeight(trWeights, id))])) } })}>{$t('全選')}</button>
      <button className="link" onClick={() => setCustom({ trWeights: { ...trWeights, ...Object.fromEntries(ids.map((id) => [id, 0])) } })}>{$t('全不選')}</button>
    </>
  );
  const mine = st.myStyles.find((x) => `my:${x.id}` === st.recipe);

  const dropOver = useDrag((x) => x.drag?.target?.kind === 'autoEdit');
  const leadDropOver = useDrag((x) => x.drag?.target?.kind === 'aeLead');
  const run = useAutoEditRun();
  const canGo = !run.running && !!songSrc && using.length > 0;
  const board = useAeBoardEdit((s) => s.board);
  const hasTake = st.takes.some((t) => t.id === st.lastTake?.id);
  const reroll = (all = false) => {
    if (board && !useAutoEditRun.getState().running) void editBoard(board, all ? { all: true } : { cuts: true, shots: true, tr: true, fx: true });
  };
  const knob = (label: string, node: React.ReactNode) => <label className="ae-knob"><span>{label}</span>{node}</label>;
  const pct = (v: number, on: (v: number) => void, max = 100) => <CommitNumber value={Math.round(v * 100)} min={0} max={max} step={5} decimals={0} suffix="%" onCommit={(x) => on(x / 100)} />;
  const beatsKnob = (i: number) => <CommitNumber value={p.beatsPerShot[i]} min={1} max={32} step={1} decimals={0} suffix={$t(' 拍')} onCommit={(v) => setLevel(i, Math.round(v))} />;

  return (
    <div className={`auto-edit-panel ae-segs-drop ${dropOver ? 'drop-here' : ''}`}>
      <AeRangeDialog />
      {/* 常用：產生、音樂與能量曲線、智慧挑選、素材、風格 */}
      <div className="ae-bar">
        {hasTake ? <>
          <button className="btn primary ae-go" disabled={run.running || !board} onClick={() => reroll()}><Dices size={15} />{$t('重抽自動的')}</button>
          <button className="btn ae-go" disabled={run.running || !board} onClick={() => reroll(true)}><Dices size={15} />{$t('全部重抽')}</button>
        </> : <button className="btn primary ae-go" disabled={!canGo} onClick={() => void generateAutoEdit(false)}><Wand2 size={15} />{$t('產生')}</button>}
      </div>

      {/* 寬的時候左右兩欄：左 = 音樂地圖（曲線、段落、分段）；右 = 分頁 */}
      <div className="ae-cols">
        <div className="ae-col ae-side">
          <div className="tabs ae-tabs" role="tablist">
            {([
              { v: 'feet', label: <>{$t('素材')}<span className="ae-count">{pick === 'list' ? segs.length : feet.length}</span></> },
              { v: 'style', label: $t('風格') },
            ] as { v: AeTab; label: React.ReactNode }[]).map((o) => (
              <button key={o.v} role="tab" aria-selected={tab === o.v} className={`tab ${tab === o.v ? 'on' : ''}`} onClick={() => useAeView.setState({ tab: o.v })}>{o.label}</button>
            ))}
          </div>

          {tab === 'feet' && (
            <div className="ae-card">
              <div className="ae-card-head">
                <span>{pick === 'list' ? $t('{0} 段', segs.length) : $t('全部素材（{0}）', feet.length)}</span>
                <span className="ae-head-actions">
                  {(pick === 'all' ? feet.length > 0 : segs.length > 0) && <button className="link" onClick={() => set({ pick: 'list', segs: [] })}>{$t('全部移除')}</button>}
                  {pick === 'list' && <button className="link" onClick={() => set({ pick: 'all', segs: [] })}>{$t('用全部素材')}</button>}
                </span>
              </div>
              <div className="ae-line ae-order">
                <span className="ae-label">{$t('素材順序')}</span>
                <Seg value={st.order} on={(v) => set({ order: v })} opts={[{ v: 'library', label: $t('清單順序') }, { v: 'shuffle', label: $t('隨機') }, { v: 'bag', label: $t('輪流') }]} />
              </div>
              <div className="ae-smart">
                <Check v={st.analyze} on={(v) => set({ analyze: v })} title={$t('依運動量、畫質、有沒有人、原本的剪接點挑片段')}>{$t('分析影片內容')}</Check>
                <div className="ae-lead-wrap"><span className="ae-label">{$t('主角')}</span>
                  <div className={`ae-lead-card ae-lead-drop lib-thumb ${leadDropOver ? 'drop-here' : ''}`} role="button" tabIndex={0}
                    onClick={(e) => openPicker(e.currentTarget, $t('選擇素材'), (close) => <AnimMediaPicker onPick={(id) => { close(); openLeadDialog(id); }} />)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.currentTarget.click(); }}>
                    {st.lead ? <><img src={st.lead.thumb} alt="" /><button className="ec-icon ae-lead-clear" title={$t('清除')} onClick={(e) => { e.stopPropagation(); set({ lead: null }); }}><X size={15} /></button></>
                      : <span><ImagePlus size={26} />{$t('主角')}</span>}
                  </div>
                </div>
                {st.lead && <Check v={!st.lead.mixed} on={(v) => { const { mixed: _, ...l } = st.lead!; set({ lead: v ? l : { ...l, mixed: true } }); }}>{$t('避開沒有主角的片段')}</Check>}
              </div>
              <SegList />
            </div>
          )}

          {tab === 'style' && (
            <div className="ae-card ae-style-management">
              <div className="ae-card-head">
                <span>{$t('風格')}</span>
                <span className="ae-head-actions">
                  <button className="ec-icon" title={$t('風格設回預設')} onClick={() => { applySettings({}, 'fresh'); useAutoEdit.getState().resetStyle(); }}><RotateCcw size={13} /></button>
                  <button className="ec-icon" title={$t('另存風格')} onClick={() => setNaming({ mode: 'save', text: mine?.name ?? '' })}><Save size={13} /></button>
                  {mine && <button className="ec-icon" title={$t('重新命名')} onClick={() => setNaming({ mode: 'rename', text: mine.name })}><Pencil size={13} /></button>}
                  {mine && <button className="ec-icon" title={$t('刪除')} onClick={() => deleteMyStyle(mine.id)}><Trash2 size={13} /></button>}
                </span>
              </div>
              {naming && (
                <input className="text-input" autoFocus value={naming.text} placeholder={$t('風格名稱')}
                  onChange={(e) => setNaming({ ...naming, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setNaming(null);
                    if (e.key !== 'Enter') return;
                    if (naming.mode === 'save') saveMyStyle(naming.text);
                    else if (mine) renameMyStyle(mine.id, naming.text);
                    setNaming(null);
                  }}
                  onBlur={() => setNaming(null)} />
              )}
              <Seg className="ae-style ae-grid4" value={st.recipe} on={(v: StyleKey) => {
                selectTemplate(v);
              }}
                opts={[
                  ...STYLE_IDS.map((v) => ({ v: v as StyleKey, label: styleName(v) })),
                  ...st.myStyles.map((m) => ({ v: `my:${m.id}` as StyleKey, label: m.name, title: m.name })),
                  ...(st.recipe === 'custom' ? [{ v: 'custom' as StyleKey, label: $t('自訂') }] : []),
                ]} />
              <div className="ae-head-actions">
                <button className="btn" onClick={() => void editZoneCells(() => editZones((list) => list.map((z) => {
                  const view = useAeBoardEdit.getState().view;
                  const source = view && songSource(useStore.getState(), view.song);
                  const beat = source && view ? zoneBeat(z.t0, source.beats, view.song.b) : 0;
                  const kind = view?.music?.sections.find((section) => section.b0 <= beat && beat < section.b1)?.kind;
                  return applyTemplate(z, zoneTemplate(useAutoEdit.getState(), kind === 'drop' ? 2 : kind === 'intro' ? 0 : 1), useAeBoardEdit.getState().board?.locks);
                })), 'all')}>
                  {$t('套用到所有段落')}
                </button>
                <button className="btn" onClick={() => { const selected = useAeBoardEdit.getState().selection;
                  const id = selected && 'zoneId' in selected ? selected.zoneId : selected?.kind === 'zone' ? selected.id : undefined;
                  const zone = currentZones().list.find((z) => z.id === id) ?? currentZones().list[0];
                  const name = window.prompt($t('風格名稱')); if (zone && name?.trim()) saveZoneStyle(name.trim(), zone);
                }}>{$t('將段落另存風格')}</button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}



