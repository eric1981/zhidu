# P0 修 bug + 关键修复

## 摘要

修复「纸读」项目 4 个影响功能正确性的 P0 问题。这些问题影响后台任务执行、重新解读的 UI 一致性、PDF 解析在国内/离线场景的可用性、以及 API Key 配置的容错性。修复范围小而聚焦，不引入新功能，仅保证现有功能正确运行。

---

## 当前状态分析

项目核心闭环（拉新 → 解读 → 阅读 → 收藏 → 进度）已跑通，但存在 4 个明确的 bug：

### Bug 1: `handlePendingTaskRuns` 后台任务 finish 调用错误
- **位置**: [backgroundTask.ts](file:///Users/eric/zhidu/frontend/lib/backend/backgroundTask.ts#L144-L161)
- **问题**: 第 149 行 `for (const task of pending)` 循环里，`task` 变量完全没被使用；第 154/156 行调 `BackgroundTask.finish(BackgroundTaskResult.Success)` 不传 `taskId`，根据 `@capgo/capacitor-background-task` API，`finish` 需要接收 `{ id, result }` 参数才能正确标记对应 task run 完成。当前写法会导致原生层记录的 pending task runs 永远不被标记完成，可能触发重复补跑。

### Bug 2: 重新解读失败后 UI 状态污染
- **位置**: [paper/page.tsx](file:///Users/eric/zhidu/frontend/app/paper/page.tsx#L118-L137) + [ingest.ts](file:///Users/eric/zhidu/frontend/lib/backend/ingest.ts#L169-L210) + [db.ts](file:///Users/eric/zhidu/frontend/lib/backend/db.ts#L192-L203)
- **问题**: 流程为 — 用户点"重新解读" → `setPaper({...paper, status:"processing", interpretation:null})` 清空 UI → 调 `processOne(id, true)` → 失败时 `processOne` 内部调 `setStatus(arxivId, 'failed', msg)`（仅改 status/error，**不清 interpretation**）→ catch 块 `fetchPaper` 重新拉取 → DB 里 status='failed' 但 interpretation 仍是旧解读 → 页面渲染逻辑（page.tsx:275 `paper.status !== "done" || !paper.interpretation`）判定为"尚未生成解读"，显示"状态: failed" → **用户原本能看到的旧解读消失了**，即使 DB 里还在。用户体感是"重新解读失败 = 解读丢了"。

### Bug 3: PDF worker 走 jsdelivr CDN
- **位置**: [arxiv.ts](file:///Users/eric/zhidu/frontend/lib/backend/arxiv.ts#L411)
- **问题**: `pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js"`。国内网络环境 jsdelivr 不稳定（间歇性超时/被墙），离线场景完全不可用。一旦 worker 加载失败，所有 PDF 解析都会失败，导致整个解读流程中断。

### Bug 4: API Key 保存无校验
- **位置**: [settings/page.tsx](file:///Users/eric/zhidu/frontend/app/settings/page.tsx#L119-L148) + [llm.ts](file:///Users/eric/zhidu/frontend/lib/backend/llm.ts)
- **问题**: `handleSaveAll` 直接 `setApiKey(apiKeyInput.trim())`，不验证 key 是否有效。用户填错 key（多空格、少字符、复制了其他平台 key）只有等拉论文跑 LLM 时才报错，且错误信息是 `DeepSeek API 错误 401: ...` 散在解读流程里，用户难定位是 key 问题。

---

## 提议的修改

### 修复 1: `handlePendingTaskRuns` 正确标记 task run 完成

**文件**: `frontend/lib/backend/backgroundTask.ts` (第 144-161 行)

**改什么**: 在循环内使用 `task.taskId`（或对应字段名）调用 `finish`，传入 result 参数。

**怎么改**:
1. 先确认 `@capgo/capacitor-background-task` 的 `getPendingTaskRunsAsync` 返回的 task 对象字段名（`taskId` 或 `id`），以及 `finish` 的参数签名。可通过查看 `node_modules/@capgo/capacitor-background-task/dist/esm/definitions.d.ts` 确认。
2. 修改循环体：
```ts
for (const task of pending) {
  try {
    const r = await cmdFetch();
    const msg = `新增 ${r.newCount} 篇 (共 ${r.total})`;
    await setLastBgFetch(Date.now(), msg);
    await BackgroundTask.finish({
      id: task.taskId,   // 字段名以 definitions.d.ts 为准
      result: BackgroundTaskResult.Success,
    });
  } catch (e) {
    await BackgroundTask.finish({
      id: task.taskId,
      result: BackgroundTaskResult.Failed,
    });
  }
}
```

**为什么**: 让每个 pending task run 被正确标记完成，避免原生层重复触发。

---

### 修复 2: 重新解读失败后恢复 DB 状态与 UI 一致

**文件**: `frontend/app/paper/page.tsx` (第 118-137 行)

**改什么**: 失败回滚时，把 DB 里被 `processOne` 改成 `failed` 的 status 改回 `done`（因为旧 interpretation 还在 DB 里没被清），然后重新拉取让 UI 显示旧解读。

**怎么改**:
```ts
async function handleReinterpret() {
  if (!paper || reinterpretting) return;
  if (!confirm("重新解读会覆盖现有解读, 确定吗?")) return;
  const origPaper = paper;  // 闭包保留原值
  setReinterpreting(true);
  setPaper({ ...paper, status: "processing", interpretation: null });
  try {
    await processOne(paper.arxiv_id, true);
    const updated = await fetchPaper(paper.arxiv_id);
    setPaper(updated);
    setError(null);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "重新解读失败";
    setError(msg);
    // processOne 失败时把 DB status 改成了 'failed', 但旧 interpretation 还在
    // 恢复 status 回 'done' 让 UI 能重新显示旧解读
    try {
      const { setStatus } = await import("@/lib/backend/db");
      await setStatus(origPaper.arxiv_id, "done");
      const restored = await fetchPaper(origPaper.arxiv_id);
      setPaper(restored);
    } catch {
      // DB 恢复也失败时, 用闭包里的 origPaper 兜底 (interpretation 可能不是最新)
      setPaper(origPaper);
    }
  } finally {
    setReinterpreting(false);
  }
}
```

**为什么**: 
- `processOne` 失败时只调 `setStatus('failed')` 不清 interpretation（见 [db.ts:192-203](file:///Users/eric/zhidu/frontend/lib/backend/db.ts#L192-L203)），DB 里旧解读还在。
- 把 status 改回 `done` 后，UI 渲染条件 `paper.status !== "done" || !paper.interpretation` 判定为 false，能正常显示 `<InterpretationView>`，用户重新看到旧解读 + 顶部 error 提示，体感是"解读没丢，只是重新生成失败"。
- 不修改 `processOne` 本身（它把失败状态记到 DB 是合理的，便于诊断），只在 UI 层做恢复。

**边界情况**: 如果 `origPaper.interpretation` 本来就是 null（用户对一篇从未成功解读的论文点"重新解读"），恢复 status=done 后 UI 会进入 `!paper.interpretation` 分支显示"尚未生成解读" — 这是合理的，因为本来就没有解读。但实际上"重新解读"按钮只在 `paper.status === "done"` 时显示（page.tsx:226），所以 origPaper.interpretation 一定非空，不会触发这个边界。

---

### 修复 3: PDF worker 改本地引用

**文件**: 
- `frontend/lib/backend/arxiv.ts` (第 405-416 行)
- `frontend/public/pdf.worker.min.js` (新增，从 node_modules 复制)
- `frontend/package.json` (加 postinstall 脚本)

**改什么**: 把 pdfjs worker 文件放本地 `public/`，代码改用相对路径，去掉对 jsdelivr CDN 的依赖。

**怎么改**:

1. **复制 worker 文件到 public/**（一次性 + postinstall 自动化）:
```bash
cp node_modules/pdfjs-dist/legacy/build/pdf.worker.min.js frontend/public/pdf.worker.min.js
```

2. **在 `frontend/package.json` 的 `scripts` 加 postinstall**:
```json
{
  "scripts": {
    "postinstall": "node -e \"require('fs').copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.js','public/pdf.worker.min.js')\"",
    "dev": "next dev",
    "build": "next build",
    "start": "next start"
  }
}
```
（postinstall 用 node 内联脚本，避免依赖额外 shell 工具，跨平台兼容）

3. **改 `arxiv.ts` 第 411 行**:
```ts
// before
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js`;

// after (Capacitor webDir=out, public/ 下文件会被复制到 out/ 根, 运行时用相对路径)
pdfjsLib.GlobalWorkerOptions.workerSrc = `pdf.worker.min.js`;
```

**为什么**:
- Next.js 静态导出 (`output: "export"`) 时，`public/` 下文件会被原样复制到 `out/` 根目录。
- Capacitor `webDir=out`，APK 打包后这些文件在 WebView 根路径下，相对路径 `pdf.worker.min.js` 可直接加载。
- 不用 `?url` import 是因为原注释提到"Next 静态导出对 ?url 处理不稳定"。
- postinstall 保证 `npm install` 后 worker 文件自动就位，换机器/CI 不会漏。

**验证**: 构建后检查 `frontend/out/pdf.worker.min.js` 存在。

---

### 修复 4: API Key 保存前校验

**文件**: 
- `frontend/lib/backend/llm.ts` (新增 `validateApiKey` 函数)
- `frontend/app/settings/page.tsx` (`handleSaveAll` 改造 + 新增 validating 状态)

**改什么**: 保存前用 DeepSeek `/models` 端点验证 key 有效性（轻量，不消耗 token），无效则不保存并提示用户。

**怎么改**:

1. **在 `llm.ts` 末尾新增**:
```ts
/**
 * 验证 DeepSeek API Key 是否有效.
 * 用 GET /models 端点 (不消耗 token, 仅鉴权校验).
 * @returns 'ok' | 'invalid' | 'network' (区分 key 错误和网络错误)
 */
export async function validateApiKey(apiKey: string): Promise<'ok' | 'invalid' | 'network'> {
  if (!apiKey) return 'invalid';
  try {
    const res: HttpResponse = await CapacitorHttp.get({
      url: `${DEEPSEEK_BASE_URL}/models`,
      headers: { Authorization: `Bearer ${apiKey}` },
      connectTimeout: 10000,
      readTimeout: 10000,
    });
    if (res.status === 200) return 'ok';
    if (res.status === 401 || res.status === 403) return 'invalid';
    return 'network';  // 5xx 等无法判断
  } catch {
    return 'network';
  }
}
```

2. **在 `settings/page.tsx` 改造 `handleSaveAll`**:
   - 新增 state: `const [validating, setValidating] = useState(false);`
   - 在保存逻辑里，当 `apiKeyInput.trim()` 非空且与当前 key 不同时，先校验：
```ts
async function handleSaveAll() {
  setSaving(true);
  setSavedMsg(null);
  try {
    const newKey = apiKeyInput.trim();
    const currentKey = await getApiKey();
    // key 有变化时先校验
    if (newKey && newKey !== currentKey) {
      setValidating(true);
      const { validateApiKey } = await import("@/lib/backend/llm");
      const result = await validateApiKey(newKey);
      setValidating(false);
      if (result === 'invalid') {
        setSavedMsg({ type: "error", text: "API Key 无效，请检查后重试" });
        return;
      }
      if (result === 'network') {
        // 网络错误时不阻塞保存，提示但允许继续
        setSavedMsg({ type: "warn", text: "无法验证 Key（网络问题），已保存，可在拉新时验证" });
      }
    }
    await setApiKey(newKey);
    // ... 原有 setConfig 逻辑不变
  } finally {
    setSaving(false);
  }
}
```

3. **UI 提示**:
   - 保存按钮在 `validating` 时显示"验证中..."禁用
   - `savedMsg` 支持 `type: "error" | "warn" | "success"` 三种样式（需检查现有 `savedMsg` 类型，若只支持 success/error 则扩展）

**为什么**:
- `/models` 端点不消耗 token，是 DeepSeek 官方推荐的 key 校验方式。
- 区分 `invalid`（key 错）和 `network`（网络问题）— key 错时阻断保存，网络问题时不阻断（避免用户在弱网下完全无法保存）。
- 仅在 key 变化时校验，避免每次保存都发请求。

**前置确认**: 需确认 DeepSeek API 是否有 `/models` 端点。若没有，改用发一个 `max_tokens=1` 的最小 chat 请求（会消耗极少量 token，但能验证）。

---

## 假设与决策

1. **不修改 `processOne` 本身** — 它把失败状态记到 DB 是合理行为（便于诊断），修复 2 只在 UI 层做状态恢复，影响范围最小。
2. **修复 3 的 postinstall 用 node 内联脚本** — 不引入新依赖，跨 macOS/Linux/Windows 兼容。
3. **修复 4 区分 invalid / network** — 避免弱网下误判 key 无效阻塞用户。
4. **不引入 SWR / 不改路由 / 不加测试** — 这些是 P1/P2 范围，本次 P0 聚焦 bug 修复。
5. **修复 1 需先确认 `@capgo/capacitor-background-task` 的 API 签名** — 计划里给出的字段名 `taskId` 和参数 `{id, result}` 是推测，实施时以 `definitions.d.ts` 为准。

---

## 验证步骤

### 修复 1 验证
- 查 `node_modules/@capgo/capacitor-background-task/dist/esm/definitions.d.ts` 确认 `finish` 和 pending task 的字段名
- 构建后看 log：模拟 pending task（或第一次启动 app），观察 `[bgTask] 有 N 个 pending task runs, 补跑` 后是否每个都被 `finish` 标记，无报错

### 修复 2 验证
- 打开一篇已解读的论文（status=done）
- 点"重新解读"
- 在 LLM 调用过程中断网（或填错 key）触发失败
- 预期：顶部显示 error 提示，但旧解读内容仍正常显示在页面上
- 检查 DB：`status` 应为 `done`（被恢复），`interpretation` 应为旧解读

### 修复 3 验证
- `npm run build` 后检查 `frontend/out/pdf.worker.min.js` 存在
- 断网启动 app，拉一篇新论文触发 PDF 解析
- 预期：worker 能加载（不再依赖 CDN），解析正常进行
- 检查 log 无 jsdelivr CDN 请求

### 修复 4 验证
- 在设置页填入一个错误 key（如 `sk-invalid123`），点保存
- 预期：显示"API Key 无效，请检查后重试"，key 不被保存
- 填入正确 key，点保存
- 预期：保存成功，无错误提示
- 断网状态下填入新 key，点保存
- 预期：显示"无法验证 Key（网络问题），已保存"，key 被保存

### 整体验证
- `npm run build` 无 TS 错误
- `sudo bash build-apk.sh` 构建 APK 成功
- 安装到手机，跑一遍完整流程：设置 → 拉新 → 解读 → 重新解读（断网测试）→ 后台任务触发
