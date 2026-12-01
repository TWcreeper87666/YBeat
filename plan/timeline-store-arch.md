# 時間軸架構統一 + store 拆出專案文件

## 現況

- `useStore`（`src/store.ts`，2100+ 行）同時放專案內容（`media`、`clips`、`effects`、`audios`、`anims`、`markers`、`tracks`、`format`）、編輯暫態（`selection`、`selected`、`clipboard`、`time`、`playing`、`loop`、`pps`、`snap`、`leftTab`、`exporting`、`activeTrack`、`upperAt`、`errors`）和所有操作。
- 「哪些欄位算專案」各處自己列：`history.ts` 的 `Doc`、`project.ts` 的 `save` / `refsOf` / `sameStore` / `packProject` / 載入 / 匯入、`projectValidate.ts`、`AeTake`（每一版各自一份時間軸）。新增一種內容要改好幾處，漏改就是存檔 / 復原不一致。
- 四種時間軸項目分四個陣列，已經有一層共用：`ItemType`、`LIST`、`KIND_OF`、`AnyItem`、`keyOf`、`patchItems`、`spansOf`。但素材引用、模組引用、驗證、重新連結還是各自對四種寫一遍。
- 軌道用「種類 + 索引」：`.track` 有 246 處、`tracks.video/fx/audio` 有 107 處。插入 / 刪除軌道時要把後面所有項目的索引改掉。
- 規模：`.clips` 324 處 / 49 檔、`.effects` 217 處、`.audios` 143 處、`.anims` 115 處、`useStore(` 156 處 / 32 檔。

## 階段 A：專案文件的單一定義（不改存檔格式）

- `src/engine/projectDoc.ts`：
  - `type Timeline = { clips; effects; audios; anims; tracks }`：主時間軸和 `AeTake` 共用。
  - `type ProjectDoc = Timeline & { media; markers; format }`，加上 `DOC_KEYS`。
  - `docOf(state)`、`sameDoc(a, b)`、`applyDoc(doc)`。
- `history.ts`、`project.ts`（存檔、dirty、自動存檔訂閱、`packProject`、載入、匯入）、`projectValidate.ts` 全部改用它。之後新增專案欄位只改這一處。
- 自動剪輯放在專案裡的部分（`segs`、`pick`、`lead`、`song`、`lastTake`、`takes`）也寫成一份 `AE_DOC_KEYS`，存檔、dirty、復原共用。

## 階段 B：編輯暫態拆成 `useSession`（不改存檔格式）

- 移到 `src/sessionStore.ts`：`time`、`playing`、`loop`、`pps`、`snap`、`leftTab`、`exporting`、`upperAt`。
  - 這些更新最頻繁（播放時每格都改 `time`），拆開後只看專案內容的元件不會跟著重算。
  - 它們也不會被誤當成專案變更。
- `selection`、`selected`、`clipboard`、`activeTrack`、`errors` **暫時留在 `useStore`**。很多專案操作（刪除、分割、貼上）要在同一次更新裡改選取，拆開就要兩個 store 同步，容易出錯；等階段 C 做完再評估。

## 階段 C：項目種類登錄表（不改存檔格式）

- `ITEM_TYPES: Record<ItemType, ItemDef>`，每種項目記：
  - 存在哪個陣列、軌道種類
  - 用到哪些素材（`mediaRefs`）、哪些模組（`moduleRefs`）
  - 重新連結（`relinkMedia`）、驗證（`validate`）
- `LIST`、`KIND_OF`、`usedMediaIds`、`projectModuleIds`、`relinkMedia`、`removeMediaEverywhere`、`projectValidate` 的時間軸部分改成跑登錄表。新增一種項目只要加一筆登錄。
- 四個陣列保留：型別清楚，渲染、時間軸各自的特殊處理不用改。

## 階段 D（改存檔格式，可選）：軌道改用穩定 id

- `tracks.video: { id, ... }[]`，項目的 `track: number` 改成 `trackId: string`。插入 / 刪除 / 移動軌道不用再改項目的索引；順序只看 `tracks` 陣列。
- 改動約 30 檔、250 處，包含時間軸拖曳、自動剪輯產生的時間軸、渲染的圖層順序。不寫舊專案轉換。
- **不建議**把四個陣列合成單一 `items` 陣列：要改 1000 處以上，好處大多已經被階段 C 拿到。

## 執行方式

- 每個階段交給 Codex 一次做完，每階段結束跑 `tsc` + 整套 `npm test`，我審 diff 後再進下一階段。
- 會改到大量進行中的 ae-board 檔案（`src/ui/aeboard/*`、`autoEditSettings.ts`、`aeBoardEdit.ts`）。建議**先把目前的改動 commit**，每階段的改動才能單獨看、出問題能單獨還原。
- 使用教學不受影響（純內部結構）。
