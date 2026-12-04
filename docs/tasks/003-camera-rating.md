# 任務 003：相機星號（評等）徽章與左滑保護

- 指派給：Gemini（agy）
- effort：medium
- 分支：`gemini/003-camera-rating`
- 建立者：Claude，日期：2026-12-04
- 狀態：完成

## 要做什麼
在分類畫面讀出每張照片在相機上打的星號（1–5），在照片角落顯示 ⭐ 徽章。對有星號的照片按「都不留」時，要按第二次才會真的執行。

## 相關規格
- `docs/spec.md` 第 6.5 節（星號張數）、第 9 節
- `docs/decisions.md` D6（已經用實際檔案驗證過星號的位置）

## 完成標準（全部達成才算完成）
- [x] 純函式 `src/logic/xmpRating.ts`：`parseXmpRating(bytes: Uint8Array): number | null`
  - 在位元組裡找 `<xmp:Rating>N</xmp:Rating>`（元素形式）或 `xmp:Rating="N"`、`xmp:Rating='N'`（屬性形式）。
  - 回傳 0–5 之間的數字；找不到就回傳 `null`。負數（例如 `-1` 代表「拒絕」）當作 0。
  - 不需要真的解析 JPEG 或 TIFF 結構。D6 證實這個欄位在前 64KB 內，直接用字串搜尋就好（用 latin1 解碼位元組）。
- [x] 單元測試附上兩個測試檔，內容是仿造真實檔案的位元組片段：
  - 一段 JPEG 的開頭：`FFD8` 加上一段 APP1 Exif 填充，接著一段 XMP APP1，裡面有 `<xmp:Rating>3</xmp:Rating>`
  - 一段 ARW 的開頭：`II*\0`，大約第 400 位元組處有 XMP，值是 0
  - 另外要測：屬性形式、找不到、值為 -1、XMP 被截斷
- [x] 讀取流程：對每組照片，用 `downloadFileRange(id, 0, 65535)` 讀 JPG 的前 64KB。如果沒有 JPG，就讀 RAW。
  - 成對照片：JPG 的值大於 0 就直接採用。JPG 是 0 或 null 時，再讀 RAW 的前 64KB（D6：任一個檔案有星號就算）。
  - 讀取跟著縮圖預載一起做：目前這張加上接下來 5 張。最多同時發 3 個請求。結果存成 `Map<stem, rating>` 快取。
  - 讀取失敗不能影響分類，徽章就不顯示。
- [x] 星號值大於 0 時，照片角落顯示 ⭐ 和星數（例如「⭐ 3」）。這張還在讀取時，不要顯示任何東西或閃爍。
- [x] **左滑保護**：照片星號大於 0 時，第一次按「都不留」（← 鍵、左滑或按鈕）**不會執行**，只顯示提示「這張在相機上打過 N 星，再按一次確認刪除」。在同一張照片上第二次按「都不留」才執行。按其他決定，或換到別張照片，提示就取消。
  - 如果星號還沒讀完就按「都不留」，照常執行，不要等待。
- [x] 進度列多一項「相機星號：N 張」，只計算已經讀到星號的照片。另外在進入分類畫面時，在背景用低並行數（2 個）把整個佇列的星號都讀完，讓這個數字逐漸接近正確值。
- [x] 測試涵蓋：`parseXmpRating` 的各種情況，以及左滑保護的狀態邏輯（建議寫成純函式或 reducer 來測）。
- [x] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 星號只是提示，**不可以**因為有星號就自動做任何決定
- 不做「只看有星號的照片」模式
- 不部署

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - 新增 `src/logic/xmpRating.ts`：`parseXmpRating(bytes)`，以 latin1 解碼位元組搜尋 `<xmp:Rating>N</xmp:Rating>` 與 `xmp:Rating="N"`／`xmp:Rating='N'`，負數視為 0，找不到或截斷回傳 `null`。
  - 新增 `src/logic/__fixtures__/sample-rating-3.jpg`、`src/logic/__fixtures__/sample-rating-0.arw`：仿造真實 JPEG（`FFD8` + APP1 Exif + XMP APP1，評等 3）與 ARW（`II*\0` + 第 400 位元組處 XMP，評等 0）的二進位測試片段。
  - 新增 `src/logic/xmpRating.test.ts`：涵蓋兩個二進位測試檔、元素／屬性（單雙引號）形式、找不到、-1、XMP 被截斷與高位元組前綴等情境。
  - 新增 `src/logic/discardGuard.ts` 與 `src/logic/discardGuard.test.ts`：左滑保護純函式狀態機與提示文字產生器（第一次攔截、第二次確認、改按其他決定或換張／復原清除、尚未讀完或 0 星直接執行）。
  - 新增 `src/logic/ratingLoader.ts` 與 `src/logic/ratingLoader.test.ts`：星號讀取器（Range `0..65535`、成對照片 JPG 優先並在 0/null 時 fallback 讀 RAW、高優先權視窗 3 並行與背景全佇列掃描 2 並行、`Map<stem, rating>` 快取與 `ratedCount` 統計、錯誤靜默略過）。
  - 修改 `src/components/SortScreen.tsx` 與 `src/index.css`：整合星號讀取器（前景目前這張＋接下來 5 張預載與背景全佇列掃描）、照片左上角 `⭐ N` 徽章（讀取中不顯示也不閃爍）、左滑保護攔截與確認提示條、進度列「相機星號：N 張」。
- 怎麼測試：
  - 執行 `npm test`：12 個測試檔、70 個單元測試全數通過（含新增的 `xmpRating.test.ts` 8 項、`discardGuard.test.ts` 6 項、`ratingLoader.test.ts` 6 項）。
  - 執行 `npm run lint`：0 errors、0 warnings。
  - 執行 `npm run build`：TypeScript 型別檢查與 Vite 建置皆通過。
- 沒做完／發現的問題：
  - 實際登入 Google Drive 對「相機 測試」中真實 RX100M7 帶星號照片（含 JPG 與 ARW）進行端對端驗證，需由 Claude 與電腦主人在瀏覽器實測（確認徽章顯示、左滑／鍵盤／按鈕二次確認手感，以及背景掃描讓「相機星號：N 張」逐步更新）。

## 審查紀錄（Claude 填）
- 2026-12-04：合格。
  - Claude 重跑過 `npm test`（70 個測試通過）、lint、build，全部通過。
  - 另外拿真實的 RX100M7 檔案 `DSC02861.JPG` 和 `.ARW` 的前 64KB 跑 `parseXmpRating`，兩個都正確讀到 0。
  - 打過星號的實際檔案還沒驗證，要等主人提供（D6 待辦）。
