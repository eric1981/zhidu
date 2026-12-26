# Git / Worktree 卫生规范

（瓦力巡检备注，2026-12-26）

## 通用规则

1. **一个 task 一个 worktree，只放一个地方**：Orca 统一用 `~/orca/workspaces/<repo>/`；不要手工新建 `/data/...`、`.tmp-worktrees/`、`.paseo/` 之类的游离 worktree。
2. **分支命名与清理**：agent 分支统一 `agent/<owner>/<task>`、`fix/...`、`codex/...`；合入主干后当天用 `git branch -d` 删本地分支，每两周 `git worktree prune`。
3. **基于最新主干开工**：开 worktree 前 `git fetch`，从最新 `main` 拉分支；长期领先/落后要及时 merge/rebase。
4. **关闭 worktree 前查未推送提交**：`git log @{u}..`（无上游则 `git log --branches --not --remotes`）为空才可删；有内容就先推送或标明保留。
5. **关闭 worktree 前查未提交改动**：`git status --porcelain` 必须为空；有改动先提交或 stash，并和正在工作的人确认。
6. **detached HEAD 不留过夜**：要么建分支、要么打 tag 并写原因。
7. **根目录只留 README.md 和 AGENTS.md**（AI 约定）；产品、设计、运维、决策记录放 `docs/`。
8. **文档随代码更新**：改行为/接口/部署方式时同步改 README 和相关 docs。
9. **没有 README 的项目要补**：至少一句话定位、怎么跑、环境变量、目录结构。

## 本项目当前备注

- 状态：1 个 worktree、1 个分支（main）、无未提交改动。
- `main` 领先 `origin/main` 1 个提交（尚未推送），需确认推送。
- 本次新建 `docs/` 目录并放入本规范。
