# 任務 010：焦距改成顯示 35mm 等效焦距

- 指派給：Gemini（agy）
- effort：medium
- 分支：`gemini/010-focal-35mm`
- 建立者：Claude，日期：2026-12-07
- 狀態：待做

## 要做什麼
主人反映分類畫面顯示「9mm」是錯的，他的相機沒有 9mm。

原因是 Drive 的 `imageMediaMetadata.focalLength` 給的是鏡頭的**實際焦距**。RX100M7 的實際焦距是 9–72mm，相機螢幕顯示的則是 **35mm 等效焦距**，也就是 24–200mm。Claude 用真實檔案 `DSC00273.JPG` 確認過：
- EXIF `FocalLength` 是 9
- EXIF `FocalLengthIn35mmFilm`（tag `0xA405`）是 24

請改成顯示 35mm 等效焦距，和相機一致。

## 完成標準（全部達成才算完成）
- [ ] **純函式** `src/logic/exifFocal35.ts`：`parseFocalLength35(bytes: Uint8Array): number | null`
  - 從 JPG 開頭（`FFD8` 後的 APP1 `Exif\0\0` 裡的 TIFF）或 ARW 開頭（本身就是 TIFF，`II*\0` 或 `MM\0*`）找到 IFD0。
  - 再透過 `ExifIFDPointer`（tag `0x8769`）進入 Exif IFD，讀 tag `0xA405`（SHORT）。
  - 大端和小端都要支援。超出範圍、被截斷或找不到時，回傳 `null`，不能拋出錯誤。
  - 測試用合成的位元組，**不要**把真實照片放進 repo。至少要測：
    - JPG 小端
    - ARW 小端
    - 大端
    - 沒有這個 tag
    - 截斷
- [ ] **讀取時機**：不另外發請求。`ratingLoader` 已經用 Range 讀了每組照片的前 64KB 來找星號，就在同一份位元組上解析等效焦距，結果依 stem 存進快取，例如在 snapshot 加上 `focal35: Map<stem, number | null>`。成對照片先用 JPG 的，JPG 讀不到才用 RAW 的。`ratingLoader` 現有的行為和測試都要保持不變，另外補上新功能的測試。
- [ ] **顯示**：
  - **分類畫面的 OSD 參數列**：有等效焦距時顯示 `24mm`。沒有的話，用實際焦距 × 2.7 四捨五入估算，顯示 `約24mm`。兩個都沒有就顯示 `—`。
  - **詳細模式和放大檢視**：顯示 `24mm（實際 9.0mm）`。
  - 規則寫成純函式，例如 `formatFocalDisplay(focal35, focalActual, mode)`，並加測試。
- [ ] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改搬檔、佇列、配對的邏輯，`ratingLoader` 只能擴充。
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不部署

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
- 怎麼測試：
- 沒做完／發現的問題：

## 審查紀錄（Claude 填）
- 
