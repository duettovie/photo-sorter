# 任務 006：分類畫面改成幾乎全螢幕的照片

- 指派給：Gemini（agy）
- effort：medium
- 分支：`gemini/006-fullscreen-photo`
- 建立者：Claude，日期：2026-12-06
- 狀態：待做

## 要做什麼
主人在正式資料夾分類時，希望照片**幾乎占滿整個螢幕**。其他介面盡量放到旁邊，或改成疊在照片上的半透明顯示，包括標題、進度、統計、背景同步狀態、決定按鈕和檔名。

這次只改分類畫面（`SortScreen`）「正在分類」時的版面。完成畫面、落單詢問畫面、待刪除複查畫面都不改。

## 相關規格
- `docs/spec.md` 第 6 節（操作方式、進度列）

## 完成標準（全部達成才算完成）
- [x] **照片占滿可視範圍**：照片區域就是整個瀏覽器視窗（`100vw` × `100dvh`）。照片用 `object-fit: contain` 完整顯示，不裁切，空白處用黑色或很深的底色。照片的上下左右**不能**被不透明的列擠掉空間。電腦和平板都一樣。
- [x] **上方資訊改成疊在照片上的半透明列**：回首頁、資料夾名稱、第幾張／總張數、各種決定的張數、預計省下、相機星號張數、落單照片提示、背景同步狀態、拍攝資訊按鈕都放在這一列。
  - 底色半透明，例如 `rgba(0,0,0,0.45)` 加 `backdrop-filter: blur(...)`。字要清楚好讀。
  - 版面要精簡：統計可以縮成一行小字或小標籤，太窄的時候可以換行或省略次要資訊，但「第幾張／總張數」一定要看得到。
  - 進度條改成貼在畫面最上緣的細線。
- [x] **下方決定按鈕改成半透明浮動**：復原、都不留、★ 都留、留 JPG 疊在照片下方。
  - 按鈕要半透明，不擋住太多照片。顏色仍然要分得出三種決定。
  - 觸控大小維持至少 44×44px（任務 005 的平板標準）。
  - 檔名標籤、「JPG＋RAW」之類的標籤也改成小的半透明標籤，放在角落。
- [x] **平常淡一點，滑鼠移過去才清楚**：上方列和下方按鈕在沒有操作時降低不透明度（例如 0.35–0.5）。滑鼠移到上面、或手指點到時，恢復完全不透明。按鍵盤做決定**不需要**讓它們變清楚。
- [x] **H 鍵隱藏所有介面**：按 H 切換「只看照片」模式，隱藏上方列、下方按鈕和檔名標籤。再按一次 H 顯示回來。
  - 隱藏時，所有鍵盤操作和滑動仍然有效。
  - 星號徽章、左滑保護提示、錯誤提示、拍攝資訊面板**不隱藏**，因為它們是重要訊息。
  - 鍵盤說明有列出快捷鍵的地方，要補上 H。
- [x] **重要訊息不能被蓋住或看不到**：星號徽章「⭐ N」、落單標籤、左滑保護提示、背景錯誤列與「重試」、拍攝資訊面板（I）在新版面都要完整可見，也不能被上方列或下方按鈕蓋住。
- [x] **滑動手感不變**：照片跟著手指移動、「留 JPG／都不留」印章提示、彈回原位，這些都照舊正常運作。在半透明列上按下手指時，不能誤觸發滑動。
- [ ] 平板（Chrome 開發者工具的 iPad 模擬，直向和橫向都要試）和一般筆電大小（1440×900）都檢查過，沒有元素重疊或超出畫面。iPad 要處理 `env(safe-area-inset-*)`。（已實作 `viewport-fit=cover`、`env(safe-area-inset-*)`、響應式斷點與動態高度位移，待登入 Google Drive 後於瀏覽器實測）
- [x] `npm test` 通過
- [x] `npm run lint` 通過
- [x] `npm run build` 通過

## 不能碰
- 不改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`GEMINI.md`、`CLAUDE.md`
- 不改任何搬檔、復原、星號讀取、佇列的邏輯（`src/logic/`、`src/drive/` 不應該有改動）
- 不改完成畫面、落單詢問畫面、待刪除複查畫面
- 不部署

## 提示（選填）
- 主要改 `src/components/SortScreen.tsx`（大約第 865 行起的 `sort-screen` 版面）和 `src/index.css` 裡 `.sort-*` 相關的樣式。
- 做法建議：`.sort-photo-stage` 用 `position: fixed; inset: 0`，上方列和下方按鈕用 `position: fixed` 疊在上面，`z-index` 比照片高。
- 「只看照片」模式用一個 `useState` 就好，不需要存到 localStorage。

---

## 實作回報（Gemini 填）
- 改了哪些檔案：
  - `index.html`：viewport meta 補上 `viewport-fit=cover`，讓 iPad 的 `env(safe-area-inset-*)` 生效。
  - `src/components/SortScreen.tsx`：
    - 只在正在分類（`isActiveSorting`）時加上 `.is-fullscreen`（與 `isUiHidden` 時的 `.is-ui-hidden`），完全不影響完成畫面、落單詢問畫面與待刪除複查畫面。
    - 新增 `H` 鍵切換「只看照片」模式（使用 `useState`，不存 localStorage），並在上方列工具區補上 `隱藏 (H)` 按鈕與快捷鍵提示（純觸控裝置 `@media (pointer: coarse)` 隱藏該按鈕以避免無鍵盤時誤觸）。
    - 新增 `headerAwake` / `footerAwake` 觸控喚醒狀態：手指點到上方列或下方按鈕時恢復不透明並在 2.5 秒後淡回，鍵盤操作不會觸發變亮。
    - 使用 `ResizeObserver` 追蹤上方列與下方浮動按鈕的實際高度（寫入 `--sort-header-height` / `--sort-footer-height`），並將星號徽章、落單標籤、左滑保護提示、檔名標籤、拍攝資訊面板移至 `.sort-stage-container` 外的同層節點，確保不被照片舞台的 stacking context 或上下半透明列蓋住。
    - 在上方列、下方按鈕、錯誤橫幅與無預覽操作按鈕加上 `onPointerDown` 停止冒泡，避免誤觸照片拖曳滑動。
  - `src/index.css`：
    - 新增 `.sort-screen.is-fullscreen` 相關樣式：照片舞台改為 `position: fixed; inset: 0; width: 100vw; height: 100dvh;` 黑底全螢幕與 `object-fit: contain`；進度條固定於最上緣 3px 細線；上方列與下方按鈕改為半透明加 `backdrop-filter: blur(...)`，平常淡化（`opacity: 0.44`），滑鼠懸停或觸控點擊時恢復 `opacity: 1`；檔名與配對標籤改為角落半透明小標籤。
    - 處理各類螢幕寬度（含筆電 1440×900、iPad 橫向／直向、手機）與 `env(safe-area-inset-*)`，維持觸控按鈕 >= 44×44px；補上 `.sort-auth-banner` 的 `z-index: 35` 避免被全螢幕舞台遮擋。
    - `.is-ui-hidden` 僅隱藏上方列、進度條、下方按鈕與檔名標籤，星號徽章、落單標籤、左滑保護提示、背景錯誤列、拍攝資訊面板維持可見。
- 怎麼測試：
  - `npm test`：18 個測試檔、115 項單元測試全部通過。
  - `npm run lint`：ESLint 檢查通過，無錯誤或警告。
  - `npm run build`：`tsc -b && vite build` 型別檢查與正式建置通過。
- 沒做完／發現的問題：
  - 本機環境無法登入 Google 帳號進入實際分類畫面，因此尚未在 Chrome 開發者工具（1440×900 筆電大小與 iPad 直向／橫向模擬）實測畫面視覺、滑動手感與實際 Drive 操作，需由 Claude 與人類登入測試資料夾（`相機 測試`）進行驗證。

## 審查紀錄（Claude 填）
- 
