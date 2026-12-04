# 任務 005：實測修正與部署到 GitHub Pages

- 指派給：Gemini（agy）
- effort：medium
- 分支：`gemini/005-deploy-fixes`
- 建立者：Claude，日期：2026-12-04
- 狀態：待做

## 要做什麼
修正主人在 2026-12-04 第一次實測（`相機/測試` 資料夾，登入、分類、復原、救回都成功）時發現的三個問題，並建立 GitHub Actions 自動部署到 GitHub Pages，讓主人在平板上也能用。

## 相關規格
- `docs/spec.md` 第 2、4、6.5、8 節

## 完成標準（全部達成才算完成）
- [ ] **修正 1：選根資料夾容易選錯層。** 主人第一次就把匯入資料夾 `2026-06-20 樣本` 本身選成了根資料夾，結果首頁顯示「沒有任何匯入資料夾」。
  - 資料夾瀏覽器上加一句說明：「請選『放匯入資料夾的那一層』，例如 `相機`，不要點進某一次的匯入資料夾」。
  - 選定時，如果這個資料夾**直接**含有 JPG、ARW、MP4，或含有 `DCIM` 子資料夾，就跳出確認：「這個資料夾看起來是一次匯入，而不是根資料夾。要改選它的上一層『<上層名稱>』嗎？」，提供「改選上一層」和「仍然使用這個資料夾」兩個選項。
  - 首頁顯示「沒有任何匯入資料夾」時，如果根資料夾本身直接含有照片，也顯示同樣的提示，並提供「改選上一層」按鈕。
- [ ] **修正 2：檔案大小顯示。** 兩個檔案共約 32MB 時，畫面顯示「0.0 GB」。所有顯示大小的地方（進度列、完成畫面、待刪除複查、丟垃圾桶的確認框）改成統一的格式化函式：小於 1GB 用 MB 顯示（例如 `31.9 MB`），1GB 以上用 GB 顯示，保留一位小數。要加測試。
- [ ] **修正 3：待刪除複查畫面「無法預覽」。** 主人實測時，一組 JPG＋RAW 在複查畫面的縮圖格和點開後的視窗都顯示「無法預覽」，但同一張照片在分類畫面顯示正常。
  - 先找出原因，寫在實作回報裡。可能的原因：複查畫面的列表沒有取得 `thumbnailLink`、縮圖網址的尺寸參數處理不同、剛搬移的檔案暫時沒有縮圖等。
  - 再補上備案順序（縮圖格和點開後的大圖都適用）：
    1. 先用 Drive 縮圖
    2. 縮圖失敗而且有 RAW，就用 ARW 內嵌預覽（`ArwPreviewLoader`）
    3. 再不行而且有 JPG，就下載 JPG 的完整檔案（只在點開大圖時才這樣做，縮圖格不要下載整個 JPG）
    4. 都失敗才顯示「無法預覽」
  - 分類畫面也套用同樣的備案（縮圖失敗時改用 ARW 內嵌預覽）。
- [ ] **部署**：新增 `.github/workflows/deploy.yml`。
  - push 到 `main` 時，執行 `npm ci`、`npm test`、`npm run build`，然後用官方的 `actions/upload-pages-artifact` 和 `actions/deploy-pages` 部署。
  - 建置時要設定 `VITE_BASE_PATH=/photo-sorter/`，`VITE_GOOGLE_CLIENT_ID` 從 repo variable `vars.VITE_GOOGLE_CLIENT_ID` 讀取。用 variable 而不是 secret，因為 Client ID 是公開資訊。
  - 不要自己去開 GitHub Pages 或設定 repo variable，這兩件事由 Claude 在合併後處理。
- [ ] **平板觸控檢查**（用 Chrome 開發者工具的 iPad 模擬就好）：
  - 三顆決定按鈕夠大，手指點得到（至少 44×44px）
  - 觸控滑動時頁面不會跟著捲動（例如用 `touch-action: none`）
  - 雙擊看原圖時頁面不會被縮放
- [ ] README 補上部署方式的說明
- [ ] `npm test`、`npm run lint`、`npm run build` 都通過

## 不能碰
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不部署、不改 GitHub 的設定（只寫 workflow 檔）

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
- 怎麼測試：
- 沒做完／發現的問題：

## 審查紀錄（Claude 填）
- 2026-12-04：
