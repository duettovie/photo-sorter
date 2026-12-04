# 任務 001：專案骨架、Google 登入、掃描匯入資料夾與配對

- 指派給：Gemini（agy）
- effort：high
- 分支：`gemini/001-scaffold`
- 建立者：Claude，日期：2026-12-04
- 狀態：完成

## 要做什麼
建立 Vite＋React＋TypeScript 專案，讓主人可以：
1. 用 Google 帳號登入
2. 選擇 Drive 的根資料夾
3. 在首頁看到每個匯入資料夾還有幾張未分類照片

同時寫好之後每個任務都會用到的兩樣東西：Drive API 模組，以及「配對」純邏輯。這個任務**不做**分類畫面。

## 相關規格
- `docs/spec.md` 第 2、3、4、5 節

## 完成標準（全部達成才算完成）
- [x] Vite＋React＋TypeScript 專案已建好，用 Vitest 跑單元測試、ESLint 做程式碼檢查。`npm run dev`、`npm test`、`npm run lint`、`npm run build` 都能執行。
- [x] `vite.config.ts` 的 `base` 可以用環境變數設定，例如 `/photo-sorter/`，供之後部署到 GitHub Pages 使用。
- [x] OAuth Client ID 從 `VITE_GOOGLE_CLIENT_ID` 讀取。要有 `.env.example`；`.env` 和 `.env.local` 都列進 `.gitignore`。
- [x] 登入功能用 Google Identity Services 的 token client，scope 是 `https://www.googleapis.com/auth/drive`。access token 只放在記憶體裡（不存進 localStorage）。token 過期時，要能用按鈕或自動方式重新取得。
- [x] Drive 模組放在 `src/drive/`，用 `fetch` 直接呼叫 REST v3，不使用 gapi client。至少要有：
  - 列出資料夾內容，要處理分頁，`fields` 要包含 `id,name,mimeType,size,parents,thumbnailLink,imageMediaMetadata,shortcutDetails`
  - 遞迴列出一個資料夾底下所有檔案
  - 找子資料夾，找不到就建立
  - 搬移檔案（`addParents`／`removeParents`）
  - 建立捷徑
  - 丟進垃圾桶（`trashed: true`）
  - 用 Range 下載檔案的一段
  - **不可以**有 `files.delete` 或 `emptyTrash`
- [x] 選根資料夾：可以用 Google Picker，或做一個簡單的資料夾瀏覽器（從「我的雲端硬碟」往下點）。選好後把資料夾 ID 和名稱存進 localStorage，首頁要提供「更換根資料夾」。
- [x] 首頁列出根資料夾底下的匯入資料夾，排除 `★全部精選`。每個資料夾顯示：未分類的照片組數、其中落單幾組、影片幾個、其他檔案幾個，以及 `待刪除/` 裡有幾個檔案。不需要的資料夾可以不顯示。
- [x] 純邏輯模組 `src/logic/pairing.ts` 加上單元測試。輸入一個匯入資料夾遞迴列出的檔案清單（每個檔案含路徑資訊），輸出：
  - 依檔名排序的照片組：`{ stem, jpg?, raw? }`。檔名主體不分大小寫，副檔名可以是 `.JPG`／`.JPEG`／`.ARW`，也不分大小寫
  - 影片清單（`.MP4`、`video/*`，以及同主體的 `.XML`、`.THM` 附屬檔）
  - 其他檔案清單
  - 已經在 `JPG/`、`RAW/`、`★精選/`、`影片/`、`待刪除/` 裡的檔案**不算**未分類
- [x] 測試要涵蓋：正常的 JPG＋ARW 配對、副檔名大小寫混用、只有 JPG、只有 RAW、檔案分散在 `DCIM/100MSDCF` 和 `101MSDCF` 兩個子資料夾、排除已分類的子資料夾、影片和它的附屬檔
- [x] README 寫明怎麼設定 `.env.local`，以及怎麼在本機啟動
- [x] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不做分類畫面（任務 002）
- 不部署

## 提示（選填）
- 你沒辦法自己登入 Google。Drive 模組用單元測試驗證就好：mock `fetch`，檢查送出的網址、header 和 body 是否正確。真的登入試用由 Claude 和人類來做。
- 本機的 OAuth 來源是 `http://localhost:5173`，人類會在 Google Cloud 設定好。
- RX100M7 的影片通常放在 `PRIVATE/M4ROOT/CLIP/`（`.MP4` 加 `.XML`），照片放在 `DCIM/100MSDCF/`。

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - 專案設定與入口：`package.json`、`package-lock.json`、`vite.config.ts`、`vitest.config.ts`、`tsconfig.json`、`tsconfig.app.json`、`tsconfig.node.json`、`eslint.config.js`、`index.html`、`.env.example`、`README.md`、`src/vite-env.d.ts`、`src/main.tsx`、`src/index.css`、`src/App.tsx`
  - Google 登入與根資料夾設定：`src/auth/googleAuth.ts`、`src/auth/useGoogleAuth.ts`、`src/auth/googleAuth.test.ts`、`src/storage/rootFolder.ts`、`src/storage/rootFolder.test.ts`
  - Drive REST v3 模組：`src/drive/types.ts`、`src/drive/client.ts`、`src/drive/index.ts`、`src/drive/client.test.ts`
  - 配對與匯入資料夾掃描純邏輯：`src/logic/pairing.ts`、`src/logic/pairing.test.ts`、`src/logic/scanner.ts`、`src/logic/scanner.test.ts`
  - 介面元件：`src/components/FolderPicker.tsx`、`src/components/HomePage.tsx`
- 怎麼測試：
  - `npm test`：通過（5 個測試檔、共 25 個單元測試全數通過），涵蓋 Drive API `fetch` mock（分頁、完整 `fields`、遞迴列檔與相對路徑、尋找或建立子資料夾、`addParents`/`removeParents` 搬移、建立捷徑、`trashed: true` 丟垃圾桶、Range 下載、401 觸發過期回呼）、配對邏輯（正常配對、大小寫與 `.JPEG`、只有 JPG、只有 RAW、跨 `DCIM/100MSDCF` 與 `101MSDCF`、排除五個已分類資料夾與巢狀子目錄、影片與 `.XML`/`.THM` 附屬檔及獨立 `.XML`、不同子資料夾同名不覆蓋）、匯入資料夾掃描（排除 `★全部精選` 與統計彙整）、OAuth token 到期與 scope 測試、rootFolder localStorage 讀寫。
  - `npm run lint`：通過（0 errors, 0 warnings）。
  - `npm run build`：通過（`tsc -b && vite build` 成功輸出 `dist/`）；另以 `VITE_BASE_PATH=/photo-sorter/` 實測建置，確認 `dist/index.html` 靜態資源路徑正確帶上 `/photo-sorter/` 前綴。
- 沒做完／發現的問題：
  - **需要真人連線驗證的部分**：由於實作環境無法登入 Google 帳號，請 Claude 與電腦主人在本機填入 `.env.local` 的 `VITE_GOOGLE_CLIENT_ID` 後，啟動 `npm run dev` 在 `相機 測試` 資料夾驗證：(1) Google Identity Services 登入與 token 過期後重新取得授權流程、(2) 資料夾瀏覽器從「我的雲端硬碟」選擇與更換根資料夾、(3) 首頁對真實 `相機 測試` 匯入資料夾的掃描與統計數字。
  - **RX100M7 影片側車檔命名備註**：目前依任務單實作「同主體的 `.XML`、`.THM` 附屬檔」（例如 `C0001.MP4` 配 `C0001.XML`）。Sony XAVC S 影片在部分機型上會產生帶後綴的側車檔（如 `C0001M01.XML`），建議用 `相機 測試` 裡的真實影片資料夾確認實際檔名規則；若有 `M01` 後綴，可在後續調整 `pairing.ts` 支援。
  - **對 `docs/workflow.md` 001–005 任務切分的建議**：
    1. **「自動搬移影片到 `影片/`」目前未明確分配到 002–004 任一任務**：001 只做到掃描與辨識影片，規格第 5 節要求影片與附屬檔自動搬進 `影片/`。建議明確納入 **002**（例如進入分類畫面時先在背景自動搬移該匯入資料夾的影片），避免遺漏。
    2. **建議把「精選捷徑（每次匯入＋全部精選）」從 003 移入 002，讓 003 專心做「相機星號＋左滑保護」**：002 的三種決定本來就包含「★ 都留」與連續復原，且 001 的 `DriveClient` 已具備 `findOrCreateSubfolder`、`createShortcut`、`trashFile`。若 002 不先實作建立／復原刪除精選捷徑，003 得回頭改寫 002 的搬檔佇列與復原資料結構。相對地，「讀相機星號（JPEG APP1 XMP／ARW TIFF tag `0x02BC` 的 Range 二進位解析）＋徽章＋左滑二次確認」是非常獨立的演算法模組，且高度依賴 D6 真實檔案驗證，讓 003 專注在星號功能會更乾淨。
    3. **002 份量偏重，可視需要微調**：若把精選捷徑放進 002，可以把「看原圖放大（F 鍵／雙擊）」與「拍攝資訊（I 鍵）」保留在 002 或視時間拆成小任務／併入 003 末尾，降低單次 review 與除錯風險。
    4. **004 清掉空資料夾的保護規則**：建議在 004 任務單明確要求只刪除原始上傳子資料夾（如 `DCIM/`、`PRIVATE/`），絕不誤刪五個分類資料夾（`JPG/`、`RAW/`、`★精選/`、`影片/`、`待刪除/`）與匯入資料夾本身。
    5. **005 部署建議**：建議在 005 明確納入 GitHub Actions 自動建置部署 workflow（設定 `VITE_BASE_PATH` 與 `VITE_GOOGLE_CLIENT_ID`），並註明需在 Google Cloud OAuth 授權 JavaScript 來源新增 GitHub Pages 網域。

## 審查紀錄（Claude 填）
- 2026-12-04：合格。Claude 重跑過 `npm test`（25 個測試通過）、`npm run lint`、`npm run build`，全部通過。確認程式裡沒有 `files.delete` 和 `emptyTrash`，token 只放在記憶體。
  - 小建議（不擋合併）：同一個主體的檔案分散在不同子資料夾時（例如 `100MSDCF` 和 `101MSDCF` 各有一個 `DSC01234`），配對時應該優先配同一個資料夾裡的檔案。可以在 002 或 004 順手處理。
  - 任務切分的建議 1、2、4、5 採用，3 維持原狀（F 鍵和 I 鍵留在 002），已經更新到 `docs/workflow.md`。
  - Google 登入、選資料夾、首頁統計要等主人設定好 Google Cloud 後，才能實際驗證。
