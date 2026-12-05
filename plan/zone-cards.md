# 獨立的分段卡片

## 目標

分段卡片可以單獨放在積木畫布上，不一定要對應一段音樂。
- 從背包把分段拖到畫布空白處：出現一張分段卡片。
- 一段音樂可以連到這張卡片，改用它的設定。
- 一張卡片可以同時給好幾段音樂用。
- 沒有連到任何一段音樂的卡片，不影響剪輯結果（跟沒連線的段落進場卡片一樣）。

## 現況

- `AeSong.zones`：每個分段 = 一段音樂（`t0..t1`）＋ 它的設定。畫布上的分段卡片就是這些 zone，位置依音樂順序排。
- 共用設定靠 `zone.groupId` 指向另一個 zone。被指向的 zone 一定也是一段音樂（`projectValidate` 也這樣檢查）。
- 段落進場卡片 `AeSong.jointCards` 已經可以不連到任何交界（`zoneId` 沒值）。分段卡片照這個做法。

## 儲存結構（要改的部分）

在 `AeSong` 加 `zoneCards?: AeZoneCard[]`：

```ts
/** 獨立的分段卡片：只有設定、沒有音樂範圍；分段用 groupId 指到它就改用它的設定 */
export interface AeZoneCard {
  id: string;
  name?: string;
  cuts; tr; speed; fx; locks?; seeds;   // 跟 AeZone 同欄位
  mediaSetId?: string;
  poolIds?: Partial<Record<'tr' | 'speed', string>>;
}
```

- `zone.groupId` 可以指向另一個 zone，或一張 `zoneCards` 的卡片。
- `projectValidate` 跟著放寬。
- 編排時取設定的地方，目前寫法是 `zones.find(id === groupId) ?? z`，改成一個 `zoneSettingsRoot(song, zone)`。用到的地方：`autoEditApply.ts` 約 709 行、`BlockCanvas` 連線與預覽。
- 畫布位置照舊存在 `canvas.pos`，key `zone:<cardId>`，跟其他卡片一樣。
- 不寫舊資料轉換：沒有 `zoneCards` 就是空的。

## 操作

| 操作 | 結果 |
|---|---|
| 背包的分段拖到畫布空白處 | 新增一張獨立分段卡片 |
| 背包的分段拖到既有分段上 | 跟現在一樣，套用設定 |
| 獨立卡片 Ctrl+C / V、Ctrl+D、放進背包 | 跟其他卡片一樣 |
| 從音樂段落的連線拉到獨立卡片 | 那段音樂連到這張卡片（`groupId` = 卡片 id） |
| 刪掉一張有連線的獨立卡片 | 連到它的音樂段落各自拿回一份它的設定，然後斷開，不會突然沒設定 |
| 音樂段落斷開連線 | 回到它自己的設定 |

## 待決定

1. 音樂段落連到獨立卡片後，它自己原本的分段卡片怎麼辦？
   - 建議：跟現在「併入其他分段」一樣先隱藏，斷開後再出現，設定不變。
2. 新增分段卡片的入口，只有背包拖出來嗎？
   - 建議：畫布空白處右鍵選單也加「新增分段」，跟「新增段落進場」一樣。
3. 獨立卡片要跟著版本走（存在 song），還是跟集合一樣跨版本？
   - 建議：跟著版本，跟段落進場卡片一致。

## 會動到的檔案

- `src/engine/autoEditSettings.ts`：型別、複製版本。
- `src/engine/autoEditApply.ts`：取設定的位置、刪卡片的處理。
- `src/engine/projectValidate.ts`
- `src/engine/aeBoardEdit.ts`：連線 / 斷開。
- `src/ui/aeboard/BlockCanvas.tsx`、`ZoneCard.tsx`：畫獨立卡片、連線、拖放。
- `src/ui/aeboard/boardClipboard.ts`：複製貼上、刪除。
- 背包：`backpack.ts`、`BackpackPanel.tsx`。
- 測試：`tests/projectDoc.test.ts`、`aeBoardEdit` 相關測試，新增 zone card 測試。
