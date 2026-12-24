# AGENTS.md：照片去留分類器的 AI 工作守則

所有在這個專案工作的 AI（Claude、Gemini 或其他）開工前，都要先讀這份檔案。

## 這是什麼專案

這是一個純前端網頁，讓電腦主人把 Sony RX100M7 拍的照片（JPG＋ARW）在 Google Drive 上快速分成三類：「留 JPG」「★ 都留」「都不留」，並在每次決定後自動搬好檔案。

- 完整規格：`docs/spec.md`
- 重要決定和理由：`docs/decisions.md`
- **`docs/` 是唯一正本。**

技術：Vite＋TypeScript＋React，用 Google Identity Services 登入，直接呼叫 Drive API v3，部署在 GitHub Pages。

## 分工

| 角色 | 負責 | 不做 |
|---|---|---|
| **Claude** | 規劃、拆任務、寫任務單、決定分工；**也實作適合自己的部分**；審查 Gemini 的改動；合併、部署 | 不當自己成果的最後審查者 |
| **Gemini**（Antigravity 終端機版 `agy`，在 Herdr 裡） | 照任務單實作分到的部分、寫測試、跑測試；審查 Claude 實作的部分 | 不改規格文件，不自己決定範圍外的事，不改 Claude 負責的檔案 |
| **Claude 子代理**（agy 額度用完時的備案） | 同 Gemini；沒有參與實作時，可審查主 Claude 的成果 | 不審查自己的成果，審查時不改檔案 |
| **人類** | 提需求、回答問題、只有本人能做的帳號設定（Google Cloud） | — |

分工原則（2026-12-25 電腦主人決定）：

- **先看額度與長處再分**：開工前看兩邊剩餘額度（`agy -p "/usage"`、`~/.claude/usage-cache.json`），由 Claude 決定分法。Claude 偏重風格方向、文案與查證、重視美感的版面、難的判斷和小修；agy 偏重生圖、量大或步驟明確的實作、腳本、照樣張延伸。做過幾次後依結果和電腦主人的喜好調整。
- **一個檔案同一時間只由一邊改**；分工寫清楚誰改哪些檔案，並告訴對方。
- **做的人不做自己的最後審查**：agy 做的由 Claude 審；Claude 做的由 agy 審，agy 額度不足時改由沒有參與的 Claude 子代理審。
- 重視外觀的工作先做一頁樣張，通過才做整份。

流程細節見 `docs/workflow.md`。

## 絕對規則（違反任何一條都要立刻停下來問人）

1. **禁止「全部自動同意」模式**：`agy` 一律用 `--mode auto`（或更嚴格的模式），不可以加 `--dangerously-skip-permissions`。Claude 不可以使用 bypass permissions。
2. **不碰專案以外的東西**：不刪除、不修改 `~/Projects/photo-sorter` 和它的 worktree 以外的檔案，不改系統設定，不用 `sudo`。
3. **開發只用測試資料**：開發和測試時，Drive 根資料夾只能是 `我的雲端硬碟/相機 測試`。**不可以**對其他任何 Drive 資料夾執行搬移、建立、丟垃圾桶等寫入動作。正式的 `相機/` 只有主人自己在網頁上操作。
4. **永遠不做永久刪除**：程式只能用 `trashed: true` 把檔案丟進垃圾桶，不可以呼叫 `files.delete` 或 `emptyTrash`。
5. **不提交機密**：存取權杖（access token）不可以寫進程式碼、文件或 log。OAuth Client ID 是公開資訊，可以放在 `.env.example` 或設定檔裡。
6. **不直接改 `main`**：所有改動都在分支上做，開 PR，審查合格才合併。主 Claude 在審查合格、測試、lint、build 都通過後可以自己合併，合併後要回報電腦主人。Gemini 和子代理不能合併。合併前一定要由沒有做那部分的一方審查合格（agy 做的由 Claude 審，Claude 做的由 agy 審；agy 額度不足時由沒有參與的 Claude 子代理審）。
7. **不確定就問**：範圍不清楚、要刪東西、要裝大型套件時，先問。

## 常用指令（專案建好之後）

```bash
npm install
npm run dev        # 本機開發伺服器（http://localhost:5173）
npm test           # 單元測試（Vitest）
npm run lint
npm run build
```

## 寫程式的規矩

- 介面文字一律使用繁體中文。
- Drive API 呼叫集中在一個模組裡，例如 `src/drive/`。配對、分類規則、XMP 解析這類純邏輯要寫成可以單獨測試的函式，並附上單元測試。測試不需要真的連到 Drive，用假的資料就可以。
- 搬檔一律用 `files.update` 的 `addParents`／`removeParents`，檔案 ID 才不會變。不可以用「複製再刪除」的方式搬檔。
- commit 訊息使用繁體中文，一句話說清楚改了什麼。
