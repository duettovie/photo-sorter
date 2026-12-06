# 任務 009：把分類畫面和放大檢視改成相機播放畫面風格（設計稿 A3）

- 指派給：Gemini（agy）
- effort：high
- 分支：`gemini/009-camera-ui-sort`
- 建立者：Claude，日期：2026-12-07
- 狀態：完成

## 要做什麼
主人在任務 008 選定了設計稿 **A3**。這個任務把 App 的**分類畫面**和**放大檢視（F 看原圖）**照設計稿改成正式的 React 實作。

照片和功能都換成真實資料，取代任務 006 的半透明疊層介面。首頁、待刪除複查、完成畫面留給任務 010。

設計稿（照著做，以它為準）：
- 分類畫面：`docs/design/008-camera-ui-a/a3-sort.html`。A3 和 A1 共用 OSD，細節可以參考 `a1-sort.html`。
- 放大檢視：`docs/design/008-camera-ui-a/zoom.html`

要在瀏覽器開設計稿，請先把 `sample.jpg` 放進 `docs/design/008-camera-ui-a/`。Claude 已經放好了，它是 gitignored，不要 commit。

## 相關規格
- `docs/spec.md` 第 6 節。6.1 已經更新：D／I 鍵循環顯示模式、H 鍵只看照片、M 鍵叫出選單。
- `docs/decisions.md` D9

## 完成標準（全部達成才算完成）
- [x] **相機圖示元件**：把設計稿裡自己畫的單色 SVG 圖示抽成 `src/components/CameraIcons.tsx`，包括：
  - 播放
  - 保護鎖
  - 星等
  - 記憶卡
  - 電池三段
  - 畫質框
  - 資料夾
  - 垃圾桶
- [x] **分類畫面版面照 A3**：
  - 滿版照片
  - OSD 加細黑描邊和陰影，照片亮也看得清楚
  - 四個角落的資訊都換成真實資料：
    - 左上：資料夾名稱和第幾張／總張數，以及留 JPG、★都留、不留的張數和預計省下的大小
    - 右上：記憶卡圖示代表背景同步狀態（已同步／處理中／失敗），電池圖示代表待處理動作數，加上 DISP 和 MENU 標示
    - 左下：檔名、畫質標示（`RAW+J`／`JPG`／`RAW`，對應成對、只有 JPG、只有 RAW），以及 `★N`（相機星號，讀到大於 0 才顯示）
    - 下方：拍攝參數
  - 取代任務 006 的 `.is-fullscreen` 半透明列，舊樣式沒用到的要刪掉。
- [x] **D 鍵（以及 I 鍵）循環三種顯示模式**：
  1. **資訊**：上面那些 OSD
  2. **詳細**：照片縮到一側，另一側顯示直方圖和完整參數表
  3. **無資訊**：只有照片

  H 鍵直接切到「無資訊」，再按一次回到前一個模式。任務 006 的 `隱藏 (H)` 按鈕拿掉。

  不管在哪個模式，星號徽章、確認框、錯誤提示都一定要看得到。
- [x] **曝光補償**：在 `src/drive/types.ts` 的 `DriveImageMediaMetadata` 加上 `exposureBias`，並在 `DRIVE_FILE_FIELDS` 確認有請求到它。`photoMeta.ts` 要把它格式化成 `±0.0`、`+0.7`、`-1.3`，沒有值時顯示 `—`，並加上測試。
- [x] **真實直方圖（詳細模式才算）**：
  - 用 Drive API `files/{id}?alt=media` 加上 Bearer token 下載（`downloadFileBlob` 或 Range），轉成 Object URL 或 `ImageBitmap`，再畫進離屏 canvas 讀像素。不要直接用 `thumbnailLink`，它會讓 canvas 被 taint。
  - 有 JPG 的照片就下載**整個 JPG**（大約 10MB），快取起來，F 放大時也用同一份。
  - 只有 RAW 的照片用 ARW 內嵌預覽的 Blob。
  - 畫進 canvas 前先縮成大約 512px 寬，再計算。
  - 計算 Y（亮度）和 RGB 分佈，寫成純函式 `computeHistogram(pixels)`，並加測試。
  - 只在進入詳細模式時才算，算好的結果依 stem 快取。計算中顯示骨架佔位，失敗就顯示「無直方圖」，不能影響分類。
- [x] **決定回饋動畫**：
  - 留 JPG：顯示 JPG 標示
  - ★ 都留：顯示保護鎖和星號
  - 都不留：顯示垃圾桶
  - 復原：顯示返回圖示

  動畫大約 0.4 秒。用遞增的 `feedbackId` 當 `key` 重新觸發動畫，並設 `pointer-events: none`。連按的時候畫面不能卡住。
- [x] **相機分頁選單（M 鍵或 MENU 按鈕）**，照 a3 的分頁：
  - **回首頁**
  - **待刪除複查**：直接進入現有的 `ReviewScreen`
  - **顯示設定**：例如「OSD 描邊／暗角 開關」、「預設顯示模式」。存到 `localStorage`。
  - **說明**：相機說明指南風格，列出所有快捷鍵和觸控手勢，內容要和實際行為一致。

  選單開著的時候：
  - ←→ 切換分頁，↑↓ 選項目，Enter 確定，Esc 或 M 關閉。
  - 選單**獨佔**鍵盤，按方向鍵**不可以**觸發分類。
- [x] **確認框改成相機選單樣式**：左滑保護（任務 003 的 `discardGuard`）改成中央黑框的「確定／取消」，選中的項目用橘色反白。
  - 照規格，「在同一張照片上第二次按都不留就執行」仍然要成立：確認框開著時再按一次 ←，就等於確定。
  - ←→ 或 ↑↓ 可以移動選項，Enter 確定，Esc 取消。
  - 確認框開著時，其他分類鍵**不可以**作用。
  - 狀態邏輯沿用並擴充 `discardGuard.ts`，要有測試。
- [x] **鍵盤層級管理**：做一個簡單的覆蓋層堆疊，可以用 hook 或 reducer。最上層獨佔鍵盤，順序如下：
  1. 放大檢視
  2. 確認框
  3. 選單
  4. 分類畫面本身

  要有單元測試，涵蓋「選單或確認框開著時，← → ↑ Z 不會觸發分類」。
- [x] **放大檢視照 zoom.html 改版**（改 `OriginalImageViewer.tsx`）：
  - 左上顯示檔名和參數，右上顯示倍率，可以切換 ×1、×2、×4、×6、×8。
  - 右下有小地圖，用橘框標出目前看的範圍。原圖的 `naturalWidth`、`naturalHeight` 就緒之後再計算橘框。
  - 操作方式：滑鼠拖曳平移、滾輪縮放、`+`／`-` 縮放、`0` 重設、點小地圖跳到那個位置、F 或 Esc 關閉。
  - iPad：雙指捏合縮放、單指拖曳。
  - 關閉時仍然要 revoke blob URL。
- [x] **觸控不能退步**：左右滑動、印章提示、彈回原位、雙擊看原圖都照舊正常。決定按鈕保持至少 44×44px。在 OSD 文字或按鈕上按下手指時，不能誤觸發滑動。
- [x] 1440×900 和 iPad 橫向 1180×820 都照設計稿呈現，處理 `safe-area-inset`。不能出現任何相機品牌的字樣。
- [x] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改搬檔、復原、佇列、星號讀取、配對的邏輯（`sortActions`、`actionQueue`、`ratingLoader`、`pairing`、`folderCache`）。只能新增或擴充純函式，例如 `computeHistogram`、`exposureBias` 格式化、`discardGuard`、覆蓋層堆疊。
- 不改首頁、待刪除複查、完成畫面的外觀（任務 010 會做）
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不 commit `sample.jpg`
- 不部署

## 提示（選填）
- 設計稿的 CSS 可以直接搬過來改，但類別名稱要加上 `cam-` 前綴，避免和舊的 `.sort-*` 衝突。
- 直方圖的下載可以和 F 放大共用同一份完整 JPG 的 Blob 快取。

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - 新增 `src/components/CameraIcons.tsx`：單色相機 SVG 圖示（播放、資料夾、保護鎖、星等、記憶卡、電池三段、畫質框、垃圾桶、返回、放大鏡）。
  - 新增 `src/components/CameraMenuModal.tsx`：相機分頁選單（回首頁、待刪除複查、顯示設定、說明），獨佔鍵盤並支援 `←→` 換頁、`↑↓` 選項目、`Enter` 執行、`Esc`/`M` 關閉。
  - 新增 `src/components/CameraConfirmDialog.tsx`：相機選單式確認框（中央黑框、橘色反白選項），供有星號照片左滑保護、同步錯誤重試與背景搬檔中離開確認使用。
  - 新增 `src/components/DetailViewPanel.tsx`：詳細模式（左側照片＋檔案大小／解析度，右側 Y/R/G/B 真實直方圖與完整 EXIF 參數表，含骨架載入與失敗「無直方圖」狀態）。
  - 修改 `src/components/SortScreen.tsx`：依 A3 設計稿改版分類畫面，整合四角真實 OSD、D/I 循環三模式與 H 切無資訊、0.4 秒決定回饋動畫（遞增 `feedbackId`、`pointer-events: none`）、覆蓋層鍵盤層級管理、詳細模式真實直方圖計算與依 stem 快取、完整 JPG Blob 共用快取、觸控滑動與防誤觸（OSD 文字與按鈕皆阻擋滑動冒泡，決定按鈕至少 44×44px）；保留落單提示與完成畫面原外觀。
  - 修改 `src/components/OriginalImageViewer.tsx`：依 `zoom.html` 改版放大檢視，含檔名與拍攝參數、×1/×2/×4/×6/×8 倍率切換、原圖 `naturalWidth`/`naturalHeight` 就緒後計算之小地圖與即時橘框、滑鼠拖曳／滾輪／鍵盤縮放重設／點小地圖跳轉／iPad 雙指捏合縮放與單指拖曳，共用完整 JPG Blob 快取並在關閉時確實 revoke Object URL。
  - 修改 `src/drive/types.ts`：`DriveImageMediaMetadata` 補上 `exposureBias`（與 `whiteBalance`），確認 `DRIVE_FILE_FIELDS` 已請求整包 `imageMediaMetadata`。
  - 修改 `src/logic/photoMeta.ts` 與 `src/logic/photoMeta.test.ts`：新增 `formatExposureBias`（`±0.0`、`+0.7`、`-1.3`、`—`）與曝光／測光／白平衡／閃光燈格式化並補齊測試。
  - 新增 `src/logic/histogram.ts` 與 `src/logic/histogram.test.ts`：純函式 `computeHistogram(pixels)`、`buildHistogramSvgPath`、`getLuminanceZoneLabel` 與離屏 canvas 縮圖（512px 寬）計算 `computeHistogramFromBlob`。
  - 新增 `src/logic/originalBlobCache.ts` 與 `src/logic/originalBlobCache.test.ts`：完整 JPG Blob LRU 快取與並發去重（供直方圖與 F 放大共用）。
  - 修改 `src/logic/discardGuard.ts` 與 `src/logic/discardGuard.test.ts`：擴充確認框選中項目與鍵盤規則（星號確認框再按一次 `←` 直接確認、`→`/`↑`/`↓` 切換選項、`Enter` 確定、`Esc` 取消、其他分類鍵不作用）與一般確認框鍵盤規則。
  - 新增 `src/logic/overlayStack.ts` 與 `src/logic/overlayStack.test.ts`：覆蓋層優先權（放大檢視 > 確認框 > 選單 > 分類畫面）與 reducer，測試驗證選單或確認框開著時 `← → ↑ Z` 不會觸發分類。
  - 新增 `src/logic/zoomViewport.ts` 與 `src/logic/zoomViewport.test.ts`：放大檢視平移 clamp 與小地圖橘框幾何純函式與測試。
  - 新增 `src/storage/displaySettings.ts` 與 `src/storage/displaySettings.test.ts`：顯示設定（預設顯示模式、OSD 細黑描邊、OSD 邊緣暗角）`localStorage` 持久化與測試。
  - 修改 `src/index.css`：新增 `cam-*` 相機分類畫面與放大檢視樣式（處理 `safe-area-inset` 與 1440×900 / 1180×820 響應式），並刪除任務 006 `.is-fullscreen` 及舊分類舞台／舊原圖檢視器等未再使用的樣式。
- 怎麼測試：
  - 執行單元測試（Vitest）：23 個測試檔案、144 個測試全部通過（涵蓋曝光補償格式化、直方圖計算與 SVG path、Blob 共用快取、discardGuard 確認框鍵盤邏輯、overlayStack 鍵盤層級獨佔、zoomViewport 小地圖幾何、displaySettings 存取等）。
  - 執行 ESLint 與 TypeScript 型別檢查、Vite 正式建置（`tsc -b && vite build`），皆 0 錯誤 0 警告通過。
  - 搜尋確認 UI 元件與樣式中未出現任何相機品牌字樣。
- 沒做完／發現的問題：
  - 需實際登入 Google Drive（使用 `我的雲端硬碟/相機 測試`）在真實瀏覽器（1440×900 與 iPad 橫向 1180×820）實測：Drive 真實照片的詳細模式直方圖計算速度與顯示、F 放大檢視原圖載入與小地圖定位、iPad 雙指捏合／單指拖曳／左右滑動與 OSD 防誤觸手感。

## 審查紀錄（Claude 填）
- 2026-12-07：合格。
  - Claude 重跑過 `npm test`（144 個測試通過）、lint、build，全部通過。
  - 搬檔、佇列、星號讀取、配對的邏輯和 `client.ts` 都沒有改動。
  - Drive 本來就請求完整的 `imageMediaMetadata`，所以讀得到 `exposureBias`。
  - 鍵盤層級：放大檢視、確認框、選單、分類畫面依序獨佔，確認框開著時再按一次 ← 等於確定。
  - 實際畫面由主人在正式網站上確認。
