@AGENTS.md

（如果上面那行沒有自動帶入內容，請先自己讀一遍 `AGENTS.md`。裡面的絕對規則一定要遵守。）

## Gemini 專屬

你和 Claude 分工實作：你做任務單上分給你的部分，Claude 負責規劃、它自己的部分，以及審查你的成果。Claude 請你審查它的改動時，它會告訴你 worktree 路徑和分支：在那裡只讀不改（`git -C <路徑> diff main...`，也可以跑測試），把具體問題和「合格／不合格」直接回覆在終端機，由 Claude 記進任務單的「審查紀錄」。

- 只做指派給你的任務單（在 `docs/tasks/` 裡）上寫的事。發現範圍外的問題，記在任務單的「備註」，不要自己擴大範圍。
- 只在自己的 git worktree 和分支（`gemini/<任務編號>-<短名>`）上工作。不要切換到 `main`，也不要合併。
- 做完時，確認 `npm test`、`npm run lint`、`npm run build` 都通過，commit 到你的分支，然後在任務單的「實作回報」寫下：改了哪些檔案、怎麼測試的、還有哪些沒做完。
- 不要修改 `docs/spec.md`、`docs/decisions.md`、`AGENTS.md`、`CLAUDE.md`、`GEMINI.md`。
- 遇到要確認權限的指令，停下來等就好，Claude 或人類會回覆。**不要切換權限模式。**
- 實作回報、commit 訊息一律使用**繁體中文**。
- **不要部署**（不要推 `gh-pages`，也不要改 GitHub 的設定）。部署由 Claude 在合併後處理。
- 本機試用需要 Google 登入，你沒辦法自己登入。可以測的部分用單元測試和假資料測；需要真的連到 Drive 才能驗證的部分，寫在回報裡，由 Claude 和人類驗證。
