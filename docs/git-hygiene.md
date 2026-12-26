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

## 实战补充（2026-12-26 巡检经验）

- **盘点游离 worktree**：`git worktree list` 对比 Orca 列表；不在 `~/orca/workspaces/` 下的一律视为待清理/待迁移（不要用 `/data`、`.paseo`、仓库内 `.tmp-worktrees`）。
- **删除前双重校验**：先确认 worktree 内 `git status --porcelain` 为空，再确认分支已并入主干（`git merge-base --is-ancestor <branch> <主干>`）；detached 的确认其 commit 已在主干。用 `git branch -d`（拒绝未合并），不要 `-D`。
- **合并冲突先 abort**：`git merge` 冲突一时解决不了就 `git merge --abort` 保持工作区干净；不要留半合并状态过夜。
- **小冲突走独立 worktree**：开 worker 从主干建临时分支，在独立 worktree 里合并 + 解决冲突 + 跑测试，确认后再快进主干（`merge --ff-only`）并清理。
- **老分支慎合**：离主干太远（主干领先 100+ 提交、重叠文件数十个、冲突上百文件）时不要硬合；保留 origin 分支归档，只 cherry-pick/重做需要的内容。
- **detached HEAD 修法**：先 `git switch 主干`，再 `git merge --ff-only <那个commit>`（它是主干后继时）；否则给它建分支。
- **push 前确认 remote 可用**：SSH deploy key 可能只读（Permission denied / marked as read only）；优先用已登录的 gh HTTPS 凭据，或先 `git ls-remote origin` 试连通。
- **有自动 sync 的仓库**：提交/合并前先看有没有后台自动提交进程，避免竞争（cherry-hermes 每 30 分钟自动 sync 提交）。
- **收尾顺序**：合并 → 测试 → 提交 → 推送 → 删 worktree（Orca 的用 `orca worktree rm --delete-branch`，游离的用 `git worktree remove`）→ 删本地分支 → `git worktree prune` → 更新巡检快照。

## 本项目当前备注

- 状态：1 个 worktree、1 个分支（main）、无未提交改动。
- `main` 领先 `origin/main` 1 个提交（尚未推送），需确认推送。
- 本次新建 `docs/` 目录并放入本规范。
