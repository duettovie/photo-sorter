# 任務 004：落單照片、待刪除複查、GB 統計、清掉空資料夾

- 指派給：Gemini（agy）
- effort：high
- 分支：`gemini/004-orphans-review`
- 建立者：Claude，日期：2026-12-04
- 狀態：完成

## 要做什麼
把分類流程補完整，讓一張卡可以從頭處理到尾：
1. 成對照片分完後，處理只有 JPG 或只有 RAW 的落單照片。
2. 在「待刪除」縮圖牆上複查，可以救回，確認後全部丟進 Drive 垃圾桶。
3. 最後把清空的原始上傳資料夾收掉。

## 相關規格
- `docs/spec.md` 第 6.5 節（GB 統計）、第 7 節、第 8 節
- `docs/decisions.md` D5

## 完成標準（全部達成才算完成）
- [x] **落單照片**（規格第 7 節）：成對照片都分完後，問「上傳完成了嗎？剩下 N 張只有 JPG 或只有 RAW」。
  - 選「已完成」：接著照同樣的操作方式處理落單照片。
  - 選「還沒」：回首頁。
  - 落單照片的決定規則照規格第 7 節。「只有 RAW」的照片按 ★ 時，捷徑指向那個 RAW。
  - 照片上要標示「只有 JPG」或「只有 RAW」。
  - 擴充 `planPairActions`，涵蓋落單照片的所有情況，並加測試。復原也必須能用。
- [x] 「只有 RAW」的預覽：Drive 有 `thumbnailLink` 就用它。沒有的話，用 Range 請求讀 ARW 的前 2.5MB，找出內嵌預覽 JPEG（`FFD8FF`…`FFD9` 之間、**完整**的最大一段）顯示。找不到就顯示「無法預覽」，但仍然可以分類。
- [x] **進度列的 GB 數**：顯示「預計省下 X.X GB」，計算方式是這次匯入的 `待刪除/` 裡所有檔案的 `size` 總和，加上這次畫面裡被決定丟進待刪除的檔案大小。復原時要扣回去。
- [x] **待刪除複查畫面**（規格第 8 節）：
  - 入口有兩個：完成畫面上的「進入待刪除複查」按鈕（任務 002 留下的停用按鈕，現在要啟用），以及首頁「待刪除」那一欄。
  - 縮圖牆：一組照片顯示一格，標示「JPG＋RAW」「只有 RAW」或「只有 JPG」。只有 RAW 的格子要用上面的內嵌預覽方式顯示。
  - 點一下格子會出現選項：「救回：留 JPG」「救回：★ 都留」「取消」。救回的照片照規格 6.2／第 7 節重新搬檔，用同一個背景佇列。
    - 注意：只有 RAW 的格子代表當初選了「留 JPG」，JPG 已經在 `JPG/` 裡了。選「★ 都留」時，要把 RAW 搬到 `RAW/`，並為 `JPG/` 裡那個同名 JPG 建精選捷徑；選「留 JPG」時，要把 RAW 搬到 `RAW/`。這兩個規則要寫成純函式並加測試。
  - 「全部丟進垃圾桶」按鈕：先跳出確認框，顯示「N 個檔案，共 X.X GB，丟進 Drive 垃圾桶，30 天內可以救回」。確認後逐一呼叫 `trashFile`，畫面上顯示進度。
- [x] **清掉空資料夾**：丟完垃圾桶後，或分類完成時沒有待刪除檔案的話，找出匯入資料夾裡**除了**這五個分類資料夾（`JPG/`、`RAW/`、`★精選/`、`影片/`、`待刪除/`）以外、裡面已經完全沒有檔案的子資料夾（例如 `DCIM/100MSDCF/`、`PRIVATE/M4ROOT/CLIP/`），把它們**丟進垃圾桶**（用 `trashFile`，不是刪除）。
  - 規則寫成純函式並加測試，至少要測：
    - 絕不處理五個分類資料夾和匯入資料夾本身
    - 子資料夾裡還有任何檔案（包括「其他檔案」）就不處理
    - 巢狀的空資料夾從最深的一層往上處理
  - `待刪除/` 清空後保留，不必移除。
- [x] 首頁的統計要反映新的狀態，例如待刪除數量歸零後，那個匯入資料夾就不再顯示。
- [x] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 絕對不可以用 `files.delete` 或 `emptyTrash`
- 不部署

## 提示（選填）
- `src/logic/sortActions.ts`（`planPairActions`、`buildUndoOps`）、`src/logic/actionQueue.ts`、`src/logic/folderCache.ts` 都可以沿用。
- ARW 內嵌預覽：Claude 用真實的 `DSC02861.ARW` 量過，裡面有三段 JPEG：
  - 第 39012 位元組開始，約 10KB（縮圖）
  - 第 135330 位元組開始，約 588KB
  - 第 847560 位元組開始，約 1.05MB，結束在約 1.9MB
  
  所以讀前 2.5MB 就涵蓋全部。用簡單的位元組搜尋找 `FFD8FF` 開頭、`FFD9` 結尾的區段就可以，不需要完整解析 TIFF。
  - 單元測試請用合成的位元組來測，**不要**把真實的 ARW 加進 repo。

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - 新增 `src/logic/arwPreview.ts`、`src/logic/arwPreview.test.ts`：ARW 前 2.5MB Range 內嵌預覽 JPEG 擷取純函式（支援多段比較、忽略截斷不完整區段、處理 EXIF APP1 內嵌小縮圖）與限流快取載入器 `ArwPreviewLoader`（含 Blob URL 釋放）。
  - 新增 `src/logic/storageStats.ts`、`src/logic/storageStats.test.ts`：檔案大小解析、每次決定新增待刪除大小／張數計算、GB 與精簡容量格式化。
  - 新增 `src/logic/pendingReview.ts`、`src/logic/pendingReview.test.ts`：待刪除檔案分組（`JPG＋RAW`、`只有 RAW`、`只有 JPG`）、`JPG/` 同名查找、`planRescueActions` 救回規則純函式與清單狀態更新。
  - 新增 `src/logic/emptyFolders.ts`、`src/logic/emptyFolders.test.ts`：`findEmptyFoldersToTrash` 空資料夾偵測純函式（排除五個分類資料夾與匯入資料夾本身、含任何檔案則保留、巢狀由最深層往上排序）與 `trashEmptyImportFolders` 清理執行器（一律呼叫 `trashFile`）。
  - 修改 `src/drive/types.ts`、`src/drive/client.ts`、`src/drive/index.ts`、`src/drive/client.test.ts`：新增 `DriveFolderNode`、`DriveFolderTree` 與 `DriveClient.listFolderTree`（支援略過頂層分類資料夾不遞迴）。
  - 修改 `src/logic/sortActions.ts`、`src/logic/sortActions.test.ts`：擴充 `planPairActions` 完整涵蓋只有 JPG 與只有 RAW 落單照片（含只有 RAW 留 JPG 搬至 `RAW/`、★ 都留捷徑指向該 RAW）及復原測試。
  - 修改 `src/logic/actionQueue.ts`：擴充 `QueueJobKind` 加入 `'rescue'`。
  - 修改 `src/components/SortScreen.tsx`：支援成對→落單詢問→落單分類→完成流程與跨階段連續復原、落單標示（「只有 JPG」／「只有 RAW」）、只有 RAW 縮圖與 ARW 內嵌預覽、進度列「預計省下 X.X GB」（復原自動扣回）、完成畫面啟用「進入待刪除複查」按鈕，以及無待刪除檔案時等待背景同步完成後自動清理空資料夾。
  - 新增 `src/components/ReviewScreen.tsx`：待刪除縮圖牆（含「只有 RAW」可視區域懶載入 ARW 內嵌預覽）、點擊救回彈窗（「救回：留 JPG」「救回：★ 都留」「取消」，透過 `ActionQueue` 背景執行）、「全部丟進垃圾桶」確認框與逐檔 `trashFile` 進度顯示、丟完後自動清理空原始子資料夾。
  - 修改 `src/components/HomePage.tsx`、`src/App.tsx`、`src/index.css`：整合首頁「待刪除/」欄位直接點擊進入複查、顯示待刪除 GB 數、首頁返回自動重掃更新狀態（待刪除與未分類皆歸零後不再顯示於待處理清單），並補齊相關介面樣式。
- 怎麼測試：
  - 單元測試（Vitest）：共 16 個測試檔、103 個測試全數通過（新增 33 個測試涵蓋落單決定與復原、ARW 合成位元組擷取、GB 統計、待刪除分組與救回規則、空資料夾偵測與清理、`DriveClient.listFolderTree`）。
  - 靜態檢查與建置：`npm test`、`npm run lint`、`npm run build` 皆通過。
- 沒做完／發現的問題：
  - 本機環境無法登入真實 Google 帳號，以下項目需由 Claude／電腦主人在測試資料夾（`我的雲端硬碟/相機 測試`）實際連到 Google Drive 驗證：
    1. 成對分完後跳出落單詢問、處理「只有 JPG」與「只有 RAW」的實際搬檔、捷徑建立與復原。
    2. 無 Drive `thumbnailLink` 的真實 Sony `.ARW` 透過 Range 讀取前 2.5MB 顯示內嵌預覽（分類畫面與待刪除縮圖牆）。
    3. 待刪除複查救回「只有 RAW」選「★ 都留」時是否正確找到 `JPG/` 內同名 JPG 建捷徑，以及「全部丟進垃圾桶」後檔案與空原始資料夾是否正確移入 Drive 垃圾桶、五個分類資料夾保持完整、回首頁後該匯入資料夾不再顯示。

## 審查紀錄（Claude 填）
- 2026-12-04：合格。
  - Claude 重跑過 `npm test`（103 個測試通過）、lint、build，全部通過。確認程式裡沒有 delete 或 emptyTrash。
  - `findEmptyFoldersToTrash`：排除了匯入資料夾本身和五個分類資料夾（掃描時就不會列進來），只看 `trashed=false` 的檔案，從最深的一層往上處理。
  - 實際連到 Drive 的驗證要等 Google Cloud 設好。
