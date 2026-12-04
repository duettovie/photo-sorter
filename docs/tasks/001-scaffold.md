# 任務 001：專案骨架、Google 登入、掃描匯入資料夾與配對

- 指派給：Gemini（agy）
- effort：high
- 分支：`gemini/001-scaffold`
- 建立者：Claude，日期：2026-12-04
- 狀態：待做

## 要做什麼
建立 Vite＋React＋TypeScript 專案，讓主人可以：
1. 用 Google 帳號登入
2. 選擇 Drive 的根資料夾
3. 在首頁看到每個匯入資料夾還有幾張未分類照片

同時寫好之後每個任務都會用到的兩樣東西：Drive API 模組，以及「配對」純邏輯。這個任務**不做**分類畫面。

## 相關規格
- `docs/spec.md` 第 2、3、4、5 節

## 完成標準（全部達成才算完成）
- [ ] Vite＋React＋TypeScript 專案已建好，用 Vitest 跑單元測試、ESLint 做程式碼檢查。`npm run dev`、`npm test`、`npm run lint`、`npm run build` 都能執行。
- [ ] `vite.config.ts` 的 `base` 可以用環境變數設定，例如 `/photo-sorter/`，供之後部署到 GitHub Pages 使用。
- [ ] OAuth Client ID 從 `VITE_GOOGLE_CLIENT_ID` 讀取。要有 `.env.example`；`.env` 和 `.env.local` 都列進 `.gitignore`。
- [ ] 登入功能用 Google Identity Services 的 token client，scope 是 `https://www.googleapis.com/auth/drive`。access token 只放在記憶體裡（不存進 localStorage）。token 過期時，要能用按鈕或自動方式重新取得。
- [ ] Drive 模組放在 `src/drive/`，用 `fetch` 直接呼叫 REST v3，不使用 gapi client。至少要有：
  - 列出資料夾內容，要處理分頁，`fields` 要包含 `id,name,mimeType,size,parents,thumbnailLink,imageMediaMetadata,shortcutDetails`
  - 遞迴列出一個資料夾底下所有檔案
  - 找子資料夾，找不到就建立
  - 搬移檔案（`addParents`／`removeParents`）
  - 建立捷徑
  - 丟進垃圾桶（`trashed: true`）
  - 用 Range 下載檔案的一段
  - **不可以**有 `files.delete` 或 `emptyTrash`
- [ ] 選根資料夾：可以用 Google Picker，或做一個簡單的資料夾瀏覽器（從「我的雲端硬碟」往下點）。選好後把資料夾 ID 和名稱存進 localStorage，首頁要提供「更換根資料夾」。
- [ ] 首頁列出根資料夾底下的匯入資料夾，排除 `★全部精選`。每個資料夾顯示：未分類的照片組數、其中落單幾組、影片幾個、其他檔案幾個，以及 `待刪除/` 裡有幾個檔案。不需要的資料夾可以不顯示。
- [ ] 純邏輯模組 `src/logic/pairing.ts` 加上單元測試。輸入一個匯入資料夾遞迴列出的檔案清單（每個檔案含路徑資訊），輸出：
  - 依檔名排序的照片組：`{ stem, jpg?, raw? }`。檔名主體不分大小寫，副檔名可以是 `.JPG`／`.JPEG`／`.ARW`，也不分大小寫
  - 影片清單（`.MP4`、`video/*`，以及同主體的 `.XML`、`.THM` 附屬檔）
  - 其他檔案清單
  - 已經在 `JPG/`、`RAW/`、`★精選/`、`影片/`、`待刪除/` 裡的檔案**不算**未分類
- [ ] 測試要涵蓋：正常的 JPG＋ARW 配對、副檔名大小寫混用、只有 JPG、只有 RAW、檔案分散在 `DCIM/100MSDCF` 和 `101MSDCF` 兩個子資料夾、排除已分類的子資料夾、影片和它的附屬檔
- [ ] README 寫明怎麼設定 `.env.local`，以及怎麼在本機啟動
- [ ] `npm test`、`npm run lint`、`npm run build` 都通過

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
- 怎麼測試：
- 沒做完／發現的問題：

## 審查紀錄（Claude 填）
- 2026-12-04：
