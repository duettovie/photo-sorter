# 照片去留分類器

把 Sony RX100M7 的 JPG＋ARW 在 Google Drive 上快速分成「留 JPG／★ 都留／都不留」的純前端網頁工具。完整規格見 `docs/spec.md`。

## 環境需求

- Node.js 20 以上（附帶 npm）
- Google Cloud 專案的 OAuth 2.0 Web 用戶端 ID（已將 `http://localhost:5173` 加入授權 JavaScript 來源）

## 本機設定

1. 安裝相依套件：

```bash
npm install
```

2. 複製範例設定檔為 `.env.local`：

```bash
cp .env.example .env.local
```

3. 編輯 `.env.local`，填入你的 Google OAuth Client ID（公開資訊，不會被 git 提交）：

```env
VITE_GOOGLE_CLIENT_ID=你的-client-id.apps.googleusercontent.com
```

> 若要指定部署的子路徑（例如 GitHub Pages 的 `/photo-sorter/`），可在環境變數或 `.env.local` 中設定 `VITE_BASE_PATH=/photo-sorter/`；預設為 `/`。

## 常用指令

```bash
npm run dev     # 啟動本機開發伺服器（預設 http://localhost:5173）
npm test        # 執行 Vitest 單元測試
npm run lint    # 執行 ESLint 檢查
npm run build   # 執行 TypeScript 型別檢查並建置正式版到 dist/
```

## 部署到 GitHub Pages

本專案已內建 GitHub Actions 工作流程（`.github/workflows/deploy.yml`），當程式碼推送到 `main` 分支（或手動觸發 workflow）時會自動執行：

1. `npm ci` 安裝相依套件
2. `npm test` 執行單元測試
3. `npm run build` 建置正式版（自動帶入 `VITE_BASE_PATH=/photo-sorter/` 與 Repository Variable `VITE_GOOGLE_CLIENT_ID`）
4. 透過 `actions/upload-pages-artifact` 與 `actions/deploy-pages` 部署到 GitHub Pages

### 初次啟用部署所需的設定

1. 在 GitHub 儲存庫的 **Settings → Pages** 中，將 **Source** 設為 **GitHub Actions**。
2. 在 **Settings → Secrets and variables → Actions → Variables** 新增 Repository Variable：
   - 名稱：`VITE_GOOGLE_CLIENT_ID`
   - 值：你的 Google OAuth 2.0 Web 用戶端 ID（公開資訊，使用 Variable 而非 Secret）
3. 在 Google Cloud Console 的 OAuth 2.0 用戶端設定中，將 `https://<你的-GitHub-帳號>.github.io` 加入「已授權的 JavaScript 來源」。

## 安全與開發提醒

- 存取權杖（access token）只保存於分頁記憶體中，不會寫入 `localStorage`。
- 開發與試用請選擇測試用的 Google Drive 根資料夾（例如 `相機 測試`）。
- 本工具永遠只將檔案移至 Google Drive 垃圾桶（`trashed: true`），不會執行永久刪除。
