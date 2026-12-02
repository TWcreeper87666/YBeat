# 波形、影片縮圖移出專案文件（使用者同意 2026-12-02）

## 為什麼

`Media` 現在直接帶著兩樣很大的東西（`src/store.ts` 的 `Media`）：
- `peaks: number[]`（`peaksPerSec` = 100）：一首 3 分鐘的歌約 18,000 個數字
- `thumb`：影片的縮圖 data URL（JPEG）；圖片的 `thumb` 本來就是 blob URL，存檔時清掉（`src/engine/project.ts` 約 122 行）

它們都在專案文件（`ProjectDoc.media`）裡，所以：
- 每次自動存檔都整份寫進 IndexedDB
- 復原紀錄的 `docOf` / `sameDoc` 每次都要比較一份很大的 `media`
- 專案包（`.ybeat`）裡也是一份很大的 JSON

## 存檔格式（要改的地方）

- `Media` 拿掉 `peaks`、`peaksPerSec`、`thumb`
- 新的快取（IndexedDB `ybeat` 資料庫多一個 store `mediaCache`，key = 素材 id）：`{ thumb?: Blob; peaks?: Float32Array; peaksPerSec?: number }`
  - 縮圖改存 Blob（不再是 data URL 字串）
  - 波形存 `Float32Array`（比 JSON 數字陣列小很多，讀寫也快）
- 執行中的資料放在一個獨立的 zustand store（`useMediaCache`：`thumbUrl(id)`、`peaks(id)`），不進專案文件、不進復原紀錄
- 專案包：快取放成包裡的獨立檔案（`cache/<素材 id>.thumb`、`cache/<素材 id>.peaks`），不放在專案 JSON 裡；匯入時寫回 `mediaCache`
- **本機自動存檔轉換一次**（跟軌道 id 同一個做法）：啟動時自動存檔裡的素材還帶著 `peaks` / `thumb`，就搬進 `mediaCache`、從文件裡拿掉、寫回去，不用重新產生。舊版 `.ybeat` 專案包不支援。轉換跟軌道 id 的放在同一個檔案，之後一起刪
- 移除素材、「移除未使用的素材」、清除所有資料時，快取一起清掉（`storageUsage.ts` 的 `pruneCaches` 也算進去）

## 行為

- 介面上看起來不變：素材庫、時間軸片段、波形、範圍條、自動剪輯的縮圖照常
- 讀到快取之前：縮圖位置顯示讀取中（跟素材還在分析時一樣），波形先不畫
- 素材遺失時：快取還在就照樣有縮圖 / 波形（跟現在一樣）

## 要改的地方（約 20 個檔案）

- 寫：`src/engine/media.ts`（新增素材時寫進快取）、`mediaBatch.ts`
- 讀波形：`audioReact.ts`、`beats.ts`、`beatThis.ts`、`beatAnalysis.ts`、`musicAnalysis.ts`、`audio.ts`、`autoEditApply.ts`，以及 `Timeline.tsx`、`RangePicker.tsx`、`SourcePanel.tsx`、`aeboard/rows.tsx`
- 讀縮圖：`LeftPanel.tsx`、`Timeline.tsx`、`AnimPanel.tsx`、`AnimMediaPicker.tsx`、`AeSegments.tsx`、`AutoEditPanel.tsx`、`Menu.tsx`、`dnd.ts`、`thumbs.ts`、`leadPick.ts`、`ai/frames.ts`、`aeboard/rows.tsx`
- 存讀：`project.ts`、`ybeatPack.ts`、`projectValidate.ts`（不再接受這三個欄位）、`storageUsage.ts`
- 測試會用假的 `peaks` 建素材（例如 `tests/aeBoardEdit.test.ts`），要改成寫進快取

## 不做

- 不改「分析結果」那些已經各自存在別的 IndexedDB 的快取（`ybeat-analysis`、`ybeat-beats`…）
- 不做縮圖的多種尺寸

## 驗證

- `tsc` + 整套 `npm test`（改儲存格式）
- 新增測試：自動存檔的轉換（`peaks` / `thumb` 搬進快取）；素材的快取寫入 / 讀回；專案文件裡沒有 `peaks` / `thumb`；專案包匯出再匯入後快取還在；移除素材後快取被清掉
- 使用者確認：轉換後重新整理，縮圖、波形都在；素材遺失時縮圖還在

## 同意後

交給 Codex 實作，Claude 審查。做完刪掉這個檔案和 `todo.md` 對應的那一行。
