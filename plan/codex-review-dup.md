# 摘要

已依 `CLAUDE.md` 唯讀審查 `src/`，未修改檔案或執行測試。找到音訊處理、節拍換算、拖曳事件及 CSS 的共用候選。主要時間視圖已使用 `wheelViewAction`、`middlePan`、`ViewScrollbar`；未發現另寫一套的 Switch／Check／Seg 或違反覆蓋式捲軸規則的實作。

# 發現清單

1. **嚴重度：中｜音訊轉單聲道重複**
   - **檔案:行號：** [audio.ts](/E:/edit/src/engine/audio.ts:187)、[speech.ts](/E:/edit/src/engine/speech.ts:42)、[beatAnalysis.ts](/E:/edit/src/engine/beatAnalysis.ts:76)、[autoEditApply.ts](/E:/edit/src/engine/autoEditApply.ts:79)（進行中的檔案）
   - **問題：** 四處都逐聲道加總並除以聲道數；`speech.ts` 與 `beatAnalysis.ts` 隨後還以幾乎相同的流程離線重取樣。
   - **建議修法：** 在 `src/engine/audio.ts` 或獨立 `audioSamples.ts` 共用 `mixToMono(buffer, from?, to?)`；再以 `resampleMono(buffer, sampleRate)` 承接兩處離線重取樣，保留各呼叫端的取樣率與範圍。

2. **嚴重度：中｜節拍尾端外推公式重複**
   - **檔案:行號：** [beats.ts](/E:/edit/src/engine/beats.ts:261)、[autoEdit.ts](/E:/edit/src/engine/autoEdit.ts:216)（進行中的檔案）
   - **問題：** 超出節拍陣列時，兩處使用相同的末尾最多八拍平均週期與外推公式。`autoEdit.ts` 額外處理空陣列及小數拍，整個函式不能直接互換。
   - **建議修法：** 將尾端週期及外推抽成 `src/engine/beats.ts` 的 `extrapolateBeatTime`；讓各自函式保留空陣列與內插處理。

3. **嚴重度：中｜指標拖曳的監聽與清理重複**
   - **檔案:行號：** [ShapeDrawer.tsx](/E:/edit/src/ui/ShapeDrawer.tsx:62)、[AudioWave.tsx](/E:/edit/src/ui/AudioWave.tsx:405)、[RangePicker.tsx](/E:/edit/src/ui/RangePicker.tsx:299)、[Preview.tsx](/E:/edit/src/ui/Preview.tsx:508)、[aeboard/rows.tsx](/E:/edit/src/ui/aeboard/rows.tsx:80)（進行中的檔案；同檔另見第 97、149、165、202 行）
   - **問題：** 多處各自註冊 `pointermove`／`pointerup` 並在結束時移除；部分使用元素捕捉，部分使用 `window`，清理方式容易分歧。
   - **建議修法：** 在 `src/ui/` 建立 `listenPointerDrag`，提供元素捕捉或 `window` 監聽、`onMove`／`onEnd` 及取消事件選項。時間軸另有依縮放與捲動重算位置的特殊行為，應保留在其呼叫端。

4. **嚴重度：低｜畫布座標換算重複**
   - **檔案:行號：** [Preview.tsx](/E:/edit/src/ui/Preview.tsx:707)、[MaskEditor.tsx](/E:/edit/src/ui/MaskEditor.tsx:340)、[ParamGizmos.tsx](/E:/edit/src/ui/ParamGizmos.tsx:194)、[ShapeDrawer.tsx](/E:/edit/src/ui/ShapeDrawer.tsx:266)
   - **問題：** 四處都以元素邊界把 `clientX/Y` 換成目標畫布尺寸的座標；其中部分以 `width || 1` 防止除零，處理不一致。
   - **建議修法：** 在 `src/ui/` 共用 `clientToCanvasPoint(clientX, clientY, rect, width, height)`，統一零尺寸處理；各工具自己的裁切或吸附留在呼叫端。

5. **嚴重度：低｜音訊淡入淡出 CSS 完全重複**
   - **檔案:行號：** [styles.css](/E:/edit/src/styles.css:364)、[styles.css](/E:/edit/src/styles.css:1314)
   - **問題：** `.audioitem .fade` 與 `.av-strip .fade` 的定位，以及 `.fade.in`／`.fade.out` 的漸層相同；前者多一個 `pointer-events: none`。
   - **建議修法：** 合併兩組選擇器的共同宣告；需要的 `pointer-events` 保留為單獨規則。

6. **嚴重度：低｜預覽媒體外觀規則重複**
   - **檔案:行號：** [styles.css](/E:/edit/src/styles.css:300)、[styles.css](/E:/edit/src/styles.css:1152)、[styles.css](/E:/edit/src/styles.css:1237)
   - **問題：** 預覽 canvas 與來源預覽的 video、img、canvas 共用相同的最大尺寸、圓角、黑底與陰影；來源預覽的 video／img 與 canvas 宣告完全相同。
   - **建議修法：** 至少合併 `.source-view :is(video, img, canvas)`；若要連主預覽一起共用，可設 `.preview-media` 類別並確認套用元素。

7. **嚴重度：低｜局部 CSS 規則可合併**
   - **檔案:行號：** [styles.css](/E:/edit/src/styles.css:1572)、[styles.css](/E:/edit/src/styles.css:1638)；[styles.css](/E:/edit/src/styles.css:1749)、[styles.css](/E:/edit/src/styles.css:1865)（auto edit 相關樣式）；[styles.css](/E:/edit/src/styles.css:717)、[styles.css](/E:/edit/src/styles.css:957)
   - **問題：** AI 區塊的 `.ec-icon` 三種狀態規則成對相同；兩種 auto edit 縮圖尺寸規則相同；關鍵影格與效果播放頭的三角形偽元素相同。
   - **建議修法：** 各對以合併選擇器共用。auto edit 縮圖規則請待進行中的介面穩定後再整理。

# 建議優先順序

1. 先共用音訊轉單聲道與重取樣，減少處理流程分歧。
2. 待 auto edit 檔案穩定後，抽取節拍尾端外推。
3. 整理指標拖曳生命週期與座標換算。
4. 最後合併 CSS 重複規則；這些屬低風險維護改善。