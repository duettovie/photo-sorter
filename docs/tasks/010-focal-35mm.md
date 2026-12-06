# 任務 010：焦距改成顯示 35mm 等效焦距

- 指派給：Gemini（agy）
- effort：medium
- 分支：`gemini/010-focal-35mm`
- 建立者：Claude，日期：2026-12-07
- 狀態：完成

## 要做什麼
主人反映分類畫面顯示「9mm」是錯的，他的相機沒有 9mm。

原因是 Drive 的 `imageMediaMetadata.focalLength` 給的是鏡頭的**實際焦距**。RX100M7 的實際焦距是 9–72mm，相機螢幕顯示的則是 **35mm 等效焦距**，也就是 24–200mm。Claude 用真實檔案 `DSC00273.JPG` 確認過：
- EXIF `FocalLength` 是 9
- EXIF `FocalLengthIn35mmFilm`（tag `0xA405`）是 24

請改成顯示 35mm 等效焦距，和相機一致。

## 完成標準（全部達成才算完成）
- [x] **純函式** `src/logic/exifFocal35.ts`：`parseFocalLength35(bytes: Uint8Array): number | null`
  - 從 JPG 開頭（`FFD8` 後的 APP1 `Exif\0\0` 裡的 TIFF）或 ARW 開頭（本身就是 TIFF，`II*\0` 或 `MM\0*`）找到 IFD0。
  - 再透過 `ExifIFDPointer`（tag `0x8769`）進入 Exif IFD，讀 tag `0xA405`（SHORT）。
  - 大端和小端都要支援。超出範圍、被截斷或找不到時，回傳 `null`，不能拋出錯誤。
  - 測試用合成的位元組，**不要**把真實照片放進 repo。至少要測：
    - JPG 小端
    - ARW 小端
    - 大端
    - 沒有這個 tag
    - 截斷
- [x] **讀取時機**：不另外發請求。`ratingLoader` 已經用 Range 讀了每組照片的前 64KB 來找星號，就在同一份位元組上解析等效焦距，結果依 stem 存進快取，例如在 snapshot 加上 `focal35: Map<stem, number | null>`。成對照片先用 JPG 的，JPG 讀不到才用 RAW 的。`ratingLoader` 現有的行為和測試都要保持不變，另外補上新功能的測試。
- [x] **顯示**：
  - **分類畫面的 OSD 參數列**：有等效焦距時顯示 `24mm`。沒有的話，用實際焦距 × 2.7 四捨五入估算，顯示 `約24mm`。兩個都沒有就顯示 `—`。
  - **詳細模式和放大檢視**：顯示 `24mm（實際 9.0mm）`。
  - 規則寫成純函式，例如 `formatFocalDisplay(focal35, focalActual, mode)`，並加測試。
- [x] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改搬檔、佇列、配對的邏輯，`ratingLoader` 只能擴充。
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不部署

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - 新增 `src/logic/exifFocal35.ts`：實作 `parseFocalLength35(bytes)`，支援 JPEG（APP1 `Exif\0\0`）與 ARW／TIFF（`II*\0` 小端與 `MM\0*` 大端），經由 IFD0 → `ExifIFDPointer (0x8769)` → Exif IFD 讀取 `FocalLengthIn35mmFilm (0xA405)`，所有邊界皆安全防呆，異常或截斷回傳 `null`。
  - 新增 `src/logic/exifFocal35.test.ts`：以合成位元組測試 JPG 小端、ARW 小端、大端、缺 tag／數值 0、逐位元組截斷與無效指標等情境。
  - 修改 `src/logic/ratingLoader.ts`、`src/logic/ratingLoader.test.ts`：在不增加任何 Range 請求的前提下，於同一次前 64KB 下載中同步解析 `focal35` 並快取於 `snapshot.focal35`（成對照片優先採用 JPG，JPG 讀不到才用 RAW）；保留原有 `fetchPairRating` 介面與所有測試不變並補上新功能測試。
  - 修改 `src/logic/photoMeta.ts`、`src/logic/photoMeta.test.ts`：新增純函式 `formatFocalDisplay(focal35, focalActual, mode)` 與 `ShootingInfo.focalLengthDetail`，並補齊單元測試。
  - 修改 `src/components/SortScreen.tsx`、`src/components/DetailViewPanel.tsx`、`src/components/OriginalImageViewer.tsx`：將 `ratingSnapshot.focal35` 接入拍攝資訊；分類畫面 OSD 顯示 `24mm`／`約24mm`／`—`，詳細模式與放大檢視顯示 `24mm（實際 9.0mm）`。
- 怎麼測試：
  - 執行 `npm test`：24 個測試檔共 153 個測試全數通過。
  - 執行 `npm run lint`：通過，無警告或錯誤。
  - 執行 `npm run build`：`tsc -b && vite build` 建置成功。
- 沒做完／發現的問題：
  - 全部完成標準均已實作並通過單元測試、lint 與 build。
  - 實際登入 Google Drive 瀏覽真實 RX100M7 照片（確認 OSD 顯示 `24mm`、詳細模式／放大檢視顯示 `24mm（實際 9.0mm）`）需由 Claude 與人類驗證。

## 審查紀錄（Claude 填）
- 2026-12-07：合格。
  - Claude 重跑過 `npm test`（153 個測試通過）、lint、build，全部通過。
  - Claude 用真實檔案 `DSC00273.JPG` 和 `.ARW` 的前 64KB 跑 `parseFocalLength35`，兩個都讀到 24。
