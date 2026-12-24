# 開發流程：Claude 規劃，兩邊分工實作

分工原則見 `AGENTS.md`「分工」。Claude 自己做的部分走同樣的流程，分支用 `claude/NNN-<短名>`，步驟 5 改由 agy 審查，合格後仍由 Claude 合併。

同一個任務兩邊都有份時，各用自己的分支和 PR。任務單寫明先後：被依賴的那份先審查、先合併，另一份再併入最新的 main、重跑測試後合併。

這個專案沿用 `~/Projects/library/docs/workflow.md` 的流程。下面只寫不一樣的地方和重點。

## 資料夾配置

```
~/Projects/
├── photo-sorter/                  ← 主資料夾（main 分支），Claude 在這裡工作
└── photo-sorter-worktrees/
    └── 001-scaffold/              ← agy 做任務 001 的工作資料夾（分支 gemini/001-scaffold）
```

## 一個任務的流程

1. Claude 複製 `docs/tasks/TEMPLATE.md`，寫成 `docs/tasks/NNN-<短名>.md`，commit 到 main。
2. Claude 建立 worktree：`git worktree add ../photo-sorter-worktrees/NNN-<短名> -b gemini/NNN-<短名>`
3. Claude 用 Herdr 派工給 agy，做法和 library workflow 的步驟 4 相同：同一時間只開一格 agy、用 `--mode auto`、照任務單指定 effort，額度用完就換組模型或改派 Claude 子代理。派工那句話：
   > 請讀 GEMINI.md（以及它引用的 AGENTS.md），然後完成 docs/tasks/NNN-<短名>.md。
4. agy 實作完，跑 `npm test`、`npm run lint`、`npm run build`，commit 到分支，填寫任務單的「實作回報」。
5. Claude 審查：看 `git diff main...`、跑測試、逐條對照完成標準。如果需要真的連到 Drive 才能驗證，就請人類登入，在 `相機 測試` 資料夾上試用。
6. 審查合格後，Claude 推上 GitHub、開 PR、合併，在 main 上重跑一次測試和 build，然後清掉 worktree 和分支。**一定要先確認 PR 已經是 MERGED 狀態，才刪除分支。**
7. 部署由 Claude 在合併後執行（任務 005 會建好部署流程）。

## 任務清單（依序派工）

| 編號 | 內容 | effort |
|---|---|---|
| 001 | 專案骨架、Google 登入、選根資料夾、掃描匯入資料夾、配對、找出影片 | high |
| 002 | 分類主畫面：滑動和按鍵、立刻搬檔（含**影片自動搬到 `影片/`**）、**精選捷徑（每次匯入一份＋全部精選）的建立與復原**、復原、預載、看原圖、拍攝資訊 | high |
| 003 | 讀相機星號（XMP 前 64KB）、星號徽章、左滑保護 | medium |
| 004 | 落單照片流程、待刪除複查和丟進垃圾桶、進度統計、清掉空資料夾（只清原始上傳的子資料夾，絕不動五個分類資料夾和匯入資料夾本身） | high |
| 005 | 用 GitHub Actions 建置並部署到 GitHub Pages（設定 `VITE_BASE_PATH`、`VITE_GOOGLE_CLIENT_ID`），在 OAuth 加上 Pages 網域，平板觸控微調 | medium |

上表依照 agy 在任務 001 回報裡的建議調整過（2026-12-04）。
