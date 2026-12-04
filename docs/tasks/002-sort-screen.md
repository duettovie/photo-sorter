# 任務 002：分類主畫面

- 指派給：Gemini（agy）
- effort：high
- 分支：`gemini/002-sort-screen`
- 建立者：Claude，日期：2026-12-04
- 狀態：待審查

## 要做什麼
在首頁點一個匯入資料夾，就進入分類畫面。主人用滑動或鍵盤，一張一張決定「留 JPG／★ 都留／都不留」，程式**立刻在背景搬檔**並建立精選捷徑，而且可以連續復原。進入畫面時，先把影片自動搬到 `影片/`。這是整個 App 最核心的畫面，**手感要快**：按鍵後的畫面切換不能等網路。

## 相關規格
- `docs/spec.md` 第 3、5、6 節（6.5 進度列只要做「第幾張／總張數」和三種決定的張數，GB 數和星號張數留給 003、004）
- `docs/decisions.md` D4、D7

## 完成標準（全部達成才算完成）
- [x] 首頁的匯入資料夾可以點進分類畫面，分類畫面有「回首頁」按鈕。
- [x] 進入畫面時，在背景把未分類的影片和它的附屬檔搬到 `影片/`，不擋住分類。
- [x] 佇列：先放成對的照片，依檔名排序。落單照片**這個任務先不顯示**（任務 004 會處理），但進度列要顯示「另有 N 張落單照片稍後處理」。
- [x] 配對改進（任務 001 審查時提的建議）：同一個主體的檔案分散在不同子資料夾時，優先配同一個資料夾裡的。要加測試。
- [x] 操作完全照規格 6.1：
  - →／右滑是留 JPG，←／左滑是都不留，↑／空白鍵／「★ 都留」按鈕是都留
  - Z／↓／「復原」按鈕是復原，F／雙擊是看原圖，I／「i」按鈕是開關拍攝資訊
  - 畫面上三顆決定按鈕可以用滑鼠點
  - 觸控滑動時，照片要跟著手指移動，並提示目前會變成哪一個決定（例如往右時顯示綠色「留 JPG」，往左顯示紅色「都不留」）。放開時超過門檻才算數，沒超過就彈回原位。
- [x] 搬檔規則完全照規格 6.2 的表格。精選捷徑同時建在這次匯入的 `★精選/` 和根資料夾的 `★全部精選/`。捷徑名稱用 JPG 的檔名。
- [x] **背景工作佇列**放在一個可以單獨測試的模組（例如 `src/logic/actionQueue.ts`）：
  - 每個決定產生一組 Drive 操作（搬移、建立捷徑）。依序執行，可以有限度地並行。
  - 失敗時自動重試，最多 3 次，間隔逐次加長。仍然失敗就在畫面上顯示明顯的錯誤，並提供「重試」。
  - 畫面上要有一個小指示，顯示「還有 N 個動作在背景處理中」。如果還有沒完成的動作，主人關閉分頁時要用 `beforeunload` 跳出警告。
- [x] **復原**：可以連續復原到這次進入畫面時的第一張。
  - 已經執行完的動作，要反向執行：把檔案搬回原本的資料夾，並把為它建的捷徑**丟進垃圾桶**。不可以用 `files.delete`。
  - 還在排隊、尚未執行的動作，直接從佇列取消。
  - 被復原的照片要回到佇列最前面並重新顯示。
- [x] 這個任務第一次需要的子資料夾（`JPG/`、`RAW/`、`★精選/`、`影片/`、`待刪除/`、根目錄的 `★全部精選/`），在第一次用到時才建立，並記住它們的 ID，不要每次都重新查詢。
- [x] 預覽：顯示 `thumbnailLink` 換成 `=s2048` 尺寸的縮圖，並預載接下來 5 張。thumbnailLink 過期時（請求失敗），要重新取得該檔案的 metadata。
- [x] 按 F 看原圖：用 `alt=media` 下載原始 JPG，轉成 blob URL 後顯示。可以放大和拖曳查看細節。按 F 或 Esc 關閉，關閉時要 revoke blob URL。
- [x] 按 I 顯示拍攝資訊：快門、光圈、ISO、焦距、拍攝時間，資料來自 `imageMediaMetadata`。快門要顯示成 `1/250` 這種格式。
- [x] 進度列：第幾張／總張數，以及三種決定各有幾張。
- [x] 整個匯入資料夾的成對照片都分完時，顯示完成畫面，並列出統計。完成畫面上有「回首頁」按鈕；「進入待刪除複查」做成停用狀態的按鈕，標示「任務 004」。
- [x] 單元測試涵蓋：
  - 決定轉成 Drive 操作的規則：三種決定 × 成對照片
  - 復原的反向操作：已執行的和還在排隊的都要測
  - 重試邏輯
  - 配對改進
  - 快門格式化
- [x] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不做相機星號（003），也不做落單照片、待刪除複查、GB 統計（004）
- 不部署

## 提示（選填）
- `src/drive/client.ts` 已經有 `moveFile`、`createShortcut`、`findOrCreateSubfolder`、`trashFile`、`listFilesRecursive` 可以用。
- 決定規則最好寫成純函式，例如 `planActions(pair, decision, folderIds) => DriveOp[]`，同時產生反向操作，方便測試和復原。
- 手感優先：按鍵後**同步**換到下一張（預載的縮圖已經在瀏覽器快取裡），Drive 的操作全部丟給佇列在背景處理。
- 觸控滑動可以直接用 Pointer Events 自己寫，不需要另外裝手勢套件。
- 真實的 Drive 測試由 Claude 和人類在 `相機 測試` 資料夾進行，你只要用 mock 測試就好。

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - Drive API 擴充：`src/drive/client.ts`、`src/drive/client.test.ts`（新增 `getFileMetadata` 供縮圖過期重取、`downloadFileBlob` 供按 F 下載原始 JPG，並在 `listFilesRecursive` 補上缺少 `parents` 時的父資料夾 ID fallback）
  - 配對改進：`src/logic/pairing.ts`、`src/logic/pairing.test.ts`（同主體分散在不同子資料夾時，優先配對同一個資料夾內的 JPG 與 RAW，剩餘再跨資料夾配對）
  - 拍攝資訊與縮圖工具：`src/logic/photoMeta.ts`、`src/logic/photoMeta.test.ts`（`toLargeThumbnailUrl` 改寫為 `=s2048`、`formatShutterSpeed` 格式化如 `1/250`、光圈／ISO／焦距／拍攝時間整理）
  - 子資料夾懶建立快取：`src/logic/folderCache.ts`、`src/logic/folderCache.test.ts`（初次用到才建立 `JPG/`、`RAW/`、`★精選/`、`影片/`、`待刪除/` 與根目錄 `★全部精選/`，含並行 Promise 去重與失敗清除快取）
  - 決定規劃與反向操作：`src/logic/sortActions.ts`、`src/logic/sortActions.test.ts`（依規格 6.2 產生三種決定的搬檔與雙精選捷徑操作、影片搬移操作，以及復原用的反向搬回與捷徑丟垃圾桶操作）
  - 背景工作佇列：`src/logic/actionQueue.ts`、`src/logic/actionQueue.test.ts`（有限度並行、同一張照片嚴格 FIFO 順序保證、失敗自動重試最多 3 次且退避延遲逐次加長、失敗後保留錯誤供單筆／全部手動重試、支援取消排隊中／中止執行中／反向還原已完成或部分失敗工作的復原）
  - 分類主畫面與原圖檢視器：`src/components/SortScreen.tsx`、`src/components/OriginalImageViewer.tsx`、`src/components/HomePage.tsx`、`src/App.tsx`、`src/index.css`（首頁點擊匯入資料夾進入分類畫面、背景自動搬影片、同步切張手感、鍵盤與 Pointer Events 觸控跟手滑動／雙擊看原圖、預載接下來 5 張縮圖與過期自動重取、原圖放大拖曳與關閉 revoke blob URL、拍攝資訊面板、進度列與背景處理指示、`beforeunload` 保護、完成畫面含統計與停用的「進入待刪除複查（任務 004）」按鈕）
- 怎麼測試：
  - `npm test`：通過（9 個測試檔、共 50 個單元測試全部通過），涵蓋三種決定 × 成對照片規劃、已執行／排隊中／執行中／部分失敗的復原與同照片復原後重做決定順序、自動重試 3 次逐次加長間隔與手動接續重試、子資料夾懶建立與並行去重、同資料夾優先配對改進、快門與拍攝資訊格式化、`=s2048` 縮圖網址轉換、新增 Drive API 方法（`getFileMetadata`、`downloadFileBlob`）。
  - `npm run lint`：通過（0 errors, 0 warnings）。
  - `npm run build`：通過（`tsc -b && vite build` 型別檢查與生產建置皆成功）。
  - 確認 `src/` 中不存在 `files.delete`、`emptyTrash` 或 HTTP `DELETE` 呼叫，復原捷徑一律呼叫 `trashFile`（`trashed: true`）。
- 沒做完／發現的問題：
  - **需真人連到 Google Drive 驗證的部分**（請在 `相機 測試` 資料夾實測）：
    1. 進入分類畫面時背景自動將影片與 `.XML`/`.THM` 搬至 `影片/`，且不擋住照片切換。
    2. 三種決定（留 JPG／★ 都留／都不留）在 Drive 上的實際搬檔結果，以及 `★精選/` 與根目錄 `★全部精選/` 的捷徑指向是否正確（檔名用 JPG 檔名）。
    3. 連續復原（包含剛按完馬上復原與搬完後復原）是否能正確搬回原資料夾並將捷徑丟進垃圾桶。
    4. 縮圖 `=s2048` 預載流暢度、縮圖過期重取、按 `F`／雙擊下載原始 JPG 並放大拖曳檢視、按 `I` 檢視真實 RX100M7 拍攝資訊（快門顯示為 `1/250` 等格式）。
    5. 平板／觸控裝置上的左右跟手滑動提示、未達門檻彈回原位、以及背景搬檔中關閉分頁的 `beforeunload` 提示。

## 審查紀錄（Claude 填）
- 2026-12-04：合格。
  - Claude 重跑過 `npm test`（50 個測試通過）、lint、build，全部通過。確認程式裡沒有 delete 或 emptyTrash。
  - `planPairActions` 符合規格 6.2；`buildUndoOps` 會反向執行，捷徑一律丟進垃圾桶。
  - Claude 自己修了一個小地方：鍵盤處理原本沒有忽略 `event.repeat`，按住方向鍵會一次滑掉好幾張，已經補上。
  - 實際連到 Drive 的驗證要等 Google Cloud 設好，在 `相機 測試` 資料夾進行。
