# 摘要

**目前的專案模型可以運作，但「什麼屬於專案文件」沒有單一來源。** 時間軸資料在 `useStore`，auto edit 的專案欄位在另一個 store，模組同時存在主 store、localStorage 與專案存檔。存檔、dirty 判定和 undo 各自列出欄位，已產生可確認的不一致。

現況是：`media`、`clips`、`effects`、`audios`、`anims`、`markers`、`tracks`、`format` 分別以陣列或物件存於主 store；片段用 `mediaId`、`moduleId` 引用素材與模組，用軌道種類加數字索引定位軌道。特效可內嵌於片段，也可作為獨立時間軸項目；動畫另有 `slots → layers` 結構。模組參數定義從模組程式碼解析，實例以寬鬆的 `ParamValues` 保存覆寫值。IndexedDB 存專案物件與媒體 Blob，`.ybeat` 將專案 JSON 和媒體打包。undo 保存主 store 的部分欄位，並透過 `trackHistory` 納入 auto edit。`uiStore` 主要保存版面偏好與暫態 UI，但主 store 仍持有選取、播放、縮放和匯出狀態。以下均為**程式碼唯讀審查**；未執行測試。

# 發現清單

1. **嚴重度：高｜[project.ts:96](/E:/edit/src/engine/project.ts:96)、[history.ts:10](/E:/edit/src/engine/history.ts:10)、[store.ts:1917](/E:/edit/src/store.ts:1917)**  
   **問題：** 模組會寫入專案存檔，但不在 autosave 的 `StoreRefs` 或 undo 的 `Doc` 中。單獨編輯、建立、刪除模組不會觸發專案 dirty／autosave，也無法用專案 undo 還原；主 store 的 localStorage 持久化不能取代專案存檔與歷史的一致性。  
   **建議修法：** 將模組納入同一份明確的 `ProjectDocument`，讓存檔、dirty 判定和 undo 從該文件取值；個人共用模組另設偏好庫，使用時明確複製或引用。

2. **嚴重度：高｜[media.ts:214](/E:/edit/src/engine/media.ts:214)、[media.ts:219](/E:/edit/src/engine/media.ts:219)、[animation.ts:13](/E:/edit/src/engine/animation.ts:13)**  
   **問題：** `removeMediaEverywhere` 移除素材及其 clip、audio，卻未處理引用該素材的動畫 slot；鎖定檢查也未涵蓋動畫。執行後可留下懸空 `mediaId`。  
   **建議修法：** 由集中式引用索引找出所有使用處，刪除前一併檢查動畫鎖定狀態；確定語意後同步刪除動畫或清空其 slot 引用，並在提交時驗證引用完整性。

3. **嚴重度：中｜[store.ts:1940](/E:/edit/src/store.ts:1940)、[store.ts:169](/E:/edit/src/store.ts:169)、[animation.ts:34](/E:/edit/src/engine/animation.ts:34)**  
   **問題：** 刪除模組的 `used` 檢查只涵蓋主要效果、片段效果、轉場與 remap，未檢查獨立效果的 `stack` 及動畫 layer 的效果。這些位置可保留已刪模組的 `moduleId`。  
   **建議修法：** 集中列舉全部 `moduleId` 引用，讓刪除檢查、重新連結和文件驗證共用；新增效果容器時只需擴充一處。

4. **嚴重度：中｜[project.ts:78](/E:/edit/src/engine/project.ts:78)、[project.ts:97](/E:/edit/src/engine/project.ts:97)、[project.ts:161](/E:/edit/src/engine/project.ts:161)** **（進行中的檔案：`autoEditSettings.ts`）**  
   **問題：** `lead` 寫入專案，卻不在 saved refs 比對或 auto edit 的 autosave 訂閱條件中。只變更指定主角時，專案可能仍顯示已儲存，且不觸發自動儲存。  
   **建議修法：** 從同一份文件欄位定義產生存檔與 dirty 判定；短期至少把 `lead` 納入兩處比對。

5. **嚴重度：中｜[project.ts:273](/E:/edit/src/engine/project.ts:273)、[project.ts:311](/E:/edit/src/engine/project.ts:311)**  
   **問題：** 專案包匯入僅淺層檢查幾個陣列及媒體 ID，隨後直接套用 `tracks`、各項目和引用。格式正確但內容損壞的包，可能留下越界軌道索引、懸空素材／模組引用或不合法參數。  
   **建議修法：** 在覆蓋現有專案前驗證完整文件：唯一 ID、軌道範圍、引用存在、基本時間數值及必要的巢狀結構；失敗時拒絕匯入並指出欄位。開發階段可直接定義新格式，無須寫舊資料轉換程式。

6. **嚴重度：低｜[store.ts:28](/E:/edit/src/store.ts:28)、[media.ts:75](/E:/edit/src/engine/media.ts:75)、[project.ts:112](/E:/edit/src/engine/project.ts:112)**  
   **問題：** 每份媒體的 `peaks` 以每秒 100 個一般數字存入專案物件與匯出 JSON；影片縮圖也以 data URL 留在 JSON。長素材和大量素材會放大存檔、匯出包與 undo 快照的記憶體成本。  
   **建議修法：** 將波形、縮圖視為可再生資產或獨立二進位快取，以媒體 ID／內容雜湊關聯；專案文件只存必要的素材中繼資料。需衡量重新分析時間。

7. **嚴重度：低｜[store.ts:247](/E:/edit/src/store.ts:247)、[uiStore.ts:11](/E:/edit/src/ui/uiStore.ts:11)、[params.ts:15](/E:/edit/src/engine/params.ts:15)**  
   **問題：** 主 store 同時承擔文件、編輯器暫態和動作；參數值是 `Record<string, number | boolean | string | number[]>`，型別無法表達特定模組的參數名稱與形狀。新增素材或屬性時，通常要同步改 `store.ts` 的實體、操作與 `LIST`／`KIND_OF`、`project.ts` 的存讀與 dirty 欄位、`history.ts` 的文件欄位，以及對應 UI／渲染分支。這是擴充成本與漏改風險，並非單一執行錯誤。  
   **建議修法：** 分離文件與 session state；用具鑑別欄位的時間軸項目型別、集中式操作與參數解碼邊界，降低各處手動同步。

# 建議的目標架構

建議採用**一份 `ProjectDocument` 作為存檔與 undo 的共同邊界**，另設 `EditorSession` 保存選取、播放頭、播放狀態、剪貼簿、匯出進度及面板狀態。軌道改用穩定 ID，時間軸項目用共同外殼與鑑別內容，例如 `TimelineItem = { id, trackId, start, duration, content: ClipContent | AudioContent | EffectContent | AnimationContent }`。素材、模組、項目各有明確 ID；片段效果與獨立效果可共用 `EffectInstance`，但保留「附著於片段」及「佔用軌道」兩種所有權。auto edit 的 `song`、`segs`、`lead` 等專案資料放入文件的 `autoEdit` 區段，個人風格偏好留在偏好 store。

存檔只序列化 `ProjectDocument`；Blob、波形、縮圖另存資產／快取。參數存**覆寫值**，在模組程式碼解析出的定義上求有效值；匯入時檢查值的型別、長度與模組引用。更新統一經文件操作，操作結束時維護引用與軌道不變式；undo／redo 記錄文件快照或操作補丁，dirty 判定使用同一文件修訂號。`usedMediaIds`、連結音訊、顯示列和參數有效值作為 selector 計算，昂貴結果按文件修訂號或素材內容鍵快取。

**取捨：** 保留現有各類陣列、只抽出共同文件邊界，改動較小，適合第一階段；進一步統一時間軸項目並改用穩定軌道 ID，可減少新類型的跨檔特例，但需要較大範圍調整時間軸操作與渲染。無須一次完成後者。

# 建議優先順序

1. **先修資料完整性：** 補齊素材與模組的引用刪除檢查，並在匯入前驗證文件。以含動畫 slot、效果 stack、無效軌道的樣本逐項驗證。
2. **統一文件邊界：** 建立 `ProjectDocument`；讓存檔、dirty 與 undo 共用欄位定義，先涵蓋模組及 auto edit 的 `lead`。驗證單獨修改每個文件欄位都能標記 dirty、儲存並 undo。
3. **分離 session 與可再生資產：** 將主 store 的 UI 暫態移出文件層；波形與縮圖改走獨立資產／快取。比較長素材專案的存檔大小及重新開啟結果。
4. **逐步統一實體與操作：** 先共用效果實例與引用索引，再替換數字軌道索引，最後收斂各類時間軸項目的新增、刪除和移動操作。每一步都可用現有各項目類型的存讀與 undo 行為獨立驗證；開發階段直接切換存檔格式即可。