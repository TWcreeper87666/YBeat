# 提案：自動剪輯鏡頭的「對焦」

## 為什麼

鏡頭的構圖是產生時自動決定的（`src/engine/autoEditApply.ts` 約 257–267 行）：
- 有主角：從主角的臉開始追。
- 沒有主角：從鏡頭中間偵測到的最大那張臉開始追（`faceAnchor` / `face`）。
- 沒偵測到臉：沒有追蹤目標，畫面置中。

臉沒被偵測到、或抓到別人時，鏡頭就沒對準，而現在沒有辦法手動修正。編排上「指定」的鏡頭只存 `{ b0, mediaId, in }`，沒有地方記對焦。

## 存檔格式（要改的地方）

- `board.shots[]`（`src/engine/autoEditSettings.ts` 約 114 行、`src/engine/autoEdit.ts` 約 199 行的 `PlanInput.board.shots`）加選填的 `focus?: { t: number; x: number; y: number; w: number; h: number }`。
  - `t`：素材時間，不含指定片段的起點，跟 `PlanShot.anchor` 同一個基準。
  - `x, y, w, h`：框，畫面比例 0..1，跟 `anchor` 同一個座標系。
- 沒有這個欄位 = 自動。舊專案不轉換。
- `projectValidate` / 自動剪輯設定的驗證接受這個欄位。
- 素材重新連結（`autoEditSettings.ts` 約 259 行 `relinkFootageId`）時，`focus` 跟著保留。

## 行為

- **鏡頭屬性**（`src/ui/aeboard/AeProps.tsx` 的 `shot` 區塊）多一列「對焦」：`Seg`「自動 / 指定」。
  - **選「指定」**：打開選影格 + 框選視窗。重用 `src/ui/LeadDialog.tsx`：把它的選影格、框選部分抽成共用元件，主角和對焦各自傳「確定」要做的事。
    - 視窗打開時停在這個鏡頭的開頭（`shot.in`），可以逐格挑。
    - 有 `focus` 時，預設顯示上次框的那一格和那個框。
    - 「確定」：把 `focus` 寫進 board，然後重新產生畫面。產生的方式照編排上其他手動修改的做法（`editBoard`）。
  - **改回「自動」**：刪掉 `focus`。
  - 已指定時，「對焦」旁邊放一個小按鈕，可以重新框。
- **產生時**（`autoEditApply.ts`）：鏡頭的 board 有 `focus` → 直接當 `anchor`，優先於主角和 `faceAnchor`。裁切的 `outOfCrop` 換算照現有 `anchor` 的處理。
  - 片段照現在的方式用 `subject: { kind: 'box', anchors }` 從那個框開始追。
  - 推近（`push`）只在有 `sh.face` 時才開。如果使用者框的不是臉，要確認有 `focus` 但沒有 `face` 時，至少跟隨鏡頭（`followCam`）會開，不要推近。實作時看現有條件決定，在回報裡說明。
- **連帶規則**：
  - 設了 `focus` 的鏡頭一定是「指定」（board 裡有這一項，固定素材和起點），重抽時不會被換掉。
  - 鏡頭換素材、或改「影片起點」時，`focus` 一起清掉，因為框的位置已經對不上了。
  - 時間軸上的鏡頭方塊有 `focus` 時，顯示一個小圖示（例如 `Crosshair`），點了跳到「對焦」那一列。
- **使用教學**：`src/ui/helpText.ts` 的自動剪輯段落補一句對焦怎麼用，同步 en / ja。

## 不做

- 不做「整段跟著框，不追蹤」的固定構圖模式，之後要的話再加。
- 不轉換舊資料。

## 驗證

- `tsc`。
- 整套 `npm test`，因為動到存檔格式。
- 新增測試：
  - 有 `focus` 的鏡頭，產生的片段 `subject.anchors[0]` 用的是 focus，有裁切時有換算。
  - 換素材或改起點時 `focus` 被清掉。
  - 存檔、匯入保留 `focus`。

## 同意後

交給 Codex 實作，Claude 審查。做完刪掉這個檔案。
