"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  getConfig,
  setApiKey,
  setConfig,
  hasApiKey,
  DEFAULTS,
  type AppConfig,
} from "@/lib/backend/config";
import { initDb, countPapers } from "@/lib/backend/db";
import { cmdAuto, cmdFetch, cmdInterpret, processOne } from "@/lib/backend/ingest";

export default function SettingsPage() {
  const [config, setConfigState] = useState<AppConfig | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // 编辑中的临时配置
  const [batchSize, setBatchSize] = useState(DEFAULTS.arxivBatchSize);
  const [categories, setCategories] = useState(
    DEFAULTS.arxivCategories.join(", ")
  );
  const [scheduleHours, setScheduleHours] = useState(
    DEFAULTS.scheduleIntervalHours
  );
  const [scheduleEnabled, setScheduleEnabled] = useState(
    DEFAULTS.scheduleEnabled
  );
  const [readerProfileInput, setReaderProfileInput] = useState("");
  const [readerInterestsInput, setReaderInterestsInput] = useState("");
  // 真后台任务
  const [bgFetchEnabled, setBgFetchEnabled] = useState(true);
  const [bgFetchIntervalMin, setBgFetchIntervalMin] = useState(360);
  const [autoInterpretOnFg, setAutoInterpretOnFg] = useState(true);
  const [bgFetchStatus, setBgFetchStatus] = useState<string>("");

  // 统计
  const [doneCount, setDoneCount] = useState<number | null>(null);
  const [pendingCount, setPendingCount] = useState<number | null>(null);

  // 运行 ingest 的状态
  const [running, setRunning] = useState<
    null | "fetch" | "interpret" | "auto" | "one" | "scheduler"
  >(null);
  const [runLog, setRunLog] = useState<string>("");
  const [arxivIdInput, setArxivIdInput] = useState("");

  // 调度器状态 (展示用)
  const [schedulerStatus, setSchedulerStatus] = useState("未启动");
  const [lastRunText, setLastRunText] = useState<string>("");

  useEffect(() => {
    (async () => {
      const cfg = await getConfig();
      setConfigState(cfg);
      setApiKeyInput(cfg.deepseekApiKey);
      setBatchSize(cfg.arxivBatchSize);
      setCategories(cfg.arxivCategories.join(", "));
      setScheduleHours(cfg.scheduleIntervalHours);
      setScheduleEnabled(cfg.scheduleEnabled);
      setReaderProfileInput(cfg.readerProfile || "");
      setReaderInterestsInput(cfg.readerInterests || "");
      setBgFetchEnabled(cfg.backgroundFetchEnabled);
      setBgFetchIntervalMin(cfg.backgroundFetchIntervalMin);
      setAutoInterpretOnFg(cfg.autoInterpretOnForeground);

      // 加载后台任务状态
      try {
        const { getBackgroundFetchStatus } = await import("@/lib/backend/backgroundTask");
        const st = await getBackgroundFetchStatus();
        if (!st.available) {
          setBgFetchStatus("系统限制");
        } else if (st.registered) {
          const t = st.lastRunTs ? new Date(st.lastRunTs).toLocaleString("zh-CN") : "—";
          setBgFetchStatus(`已注册 · 上次: ${t} · ${st.lastResult || "—"}`);
        } else {
          setBgFetchStatus("未注册");
        }
      } catch {
        setBgFetchStatus("查询失败");
      }

      try {
        await initDb();
        setDoneCount(await countPapers("done"));
        const pending = await countPapers("pending");
        const failed = await countPapers("failed");
        setPendingCount(pending + failed);
      } catch (e) {
        console.warn("[settings] initDb failed:", e);
      }

      // 加载调度器状态
      try {
        const { getSchedulerStatus } = await import("@/lib/backend/scheduler");
        const status = getSchedulerStatus();
        setSchedulerStatus(status.hasTimer ? "运行中" : "未启动");

        // 读上次执行时间
        const { Preferences } = await import("@capacitor/preferences");
        const { value } = await Preferences.get({ key: "last_auto_run_ts" });
        if (value) {
          const ts = Number(value);
          const date = new Date(ts);
          const minsAgo = Math.round((Date.now() - ts) / 1000 / 60);
          setLastRunText(`${date.toLocaleString("zh-CN")} (${minsAgo} 分钟前)`);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  async function handleSaveAll() {
    setSaving(true);
    setSavedMsg(null);
    try {
      await setApiKey(apiKeyInput.trim());
      await setConfig({
        arxivBatchSize: Number(batchSize) || DEFAULTS.arxivBatchSize,
        arxivCategories: categories
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        scheduleIntervalHours:
          Number(scheduleHours) || DEFAULTS.scheduleIntervalHours,
        scheduleEnabled,
        readerProfile: readerProfileInput,
        readerInterests: readerInterestsInput,
        backgroundFetchEnabled: bgFetchEnabled,
        backgroundFetchIntervalMin: Number(bgFetchIntervalMin) || 360,
        autoInterpretOnForeground: autoInterpretOnFg,
      });
      // 保存后同步注册/取消后台任务
      try {
        const { registerBackgroundFetch, unregisterBackgroundFetch } = await import("@/lib/backend/backgroundTask");
        if (bgFetchEnabled) {
          await registerBackgroundFetch(Number(bgFetchIntervalMin) || 360);
        } else {
          await unregisterBackgroundFetch();
        }
      } catch (e) {
        console.warn("[settings] 同步后台任务失败:", e);
      }
      setSavedMsg("已保存");
    } catch (e) {
      setSavedMsg(
        "保存失败: " + (e instanceof Error ? e.message : String(e))
      );
    } finally {
      setSaving(false);
      setTimeout(() => setSavedMsg(null), 3000);
    }
  }

  function appendLog(line: string) {
    setRunLog((prev) => prev + line + "\n");
  }

  async function refreshCounts() {
    try {
      setDoneCount(await countPapers("done"));
      const pending = await countPapers("pending");
      const failed = await countPapers("failed");
      setPendingCount(pending + failed);
    } catch {
      /* ignore */
    }
  }

  async function runFetch() {
    setRunning("fetch");
    setRunLog("");
    appendLog("→ 拉取最新论文...");
    try {
      const r = await cmdFetch();
      appendLog(`✓ 新增 ${r.newCount} 篇 (共拉到 ${r.total} 篇)`);
      await refreshCounts();
    } catch (e) {
      appendLog(
        "✗ 失败: " + (e instanceof Error ? e.message : String(e))
      );
    } finally {
      setRunning(null);
    }
  }

  async function runInterpret() {
    setRunning("interpret");
    setRunLog("");
    appendLog("→ 为 pending 论文生成解读...");
    try {
      const r = await cmdInterpret(10);
      if (r.total === 0) {
        appendLog("✓ 没有待解读的论文");
      } else {
        appendLog(`✓ 完成: 共 ${r.total} 篇, 成功 ${r.success}, 失败 ${r.failed}`);
        if (r.errors.length > 0) {
          appendLog("失败详情:");
          r.errors.forEach((e) => appendLog("  " + e));
        }
      }
      await refreshCounts();
    } catch (e) {
      appendLog("✗ 失败: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setRunning(null);
    }
  }

  async function runAuto() {
    setRunning("auto");
    setRunLog("");
    appendLog("→ 一键执行: fetch + interpret");
    try {
      const r = await cmdAuto();
      appendLog(
        `✓ 完成: 已解读从 ${r.before} → ${r.after} (新增 ${r.after - r.before} 篇)`
      );
      await refreshCounts();
    } catch (e) {
      appendLog(
        "✗ 失败: " + (e instanceof Error ? e.message : String(e))
      );
    } finally {
      setRunning(null);
    }
  }

  async function runSchedulerNow() {
    setRunning("scheduler");
    setRunLog("");
    appendLog("→ 触发定时任务...");
    try {
      const { triggerNow } = await import("@/lib/backend/scheduler");
      await triggerNow();
      appendLog("✓ 定时任务已触发, 后台执行中");
      await refreshCounts();
    } catch (e) {
      appendLog("✗ 失败: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setRunning(null);
    }
  }

  async function runOne() {
    const aid = arxivIdInput.trim();
    if (!aid) {
      setRunLog("请先填入 arxiv id");
      return;
    }
    setRunning("one");
    setRunLog("");
    appendLog(`→ 单篇处理: ${aid}`);
    try {
      await processOne(aid, true);
      appendLog("✓ 完成");
      await refreshCounts();
    } catch (e) {
      appendLog(
        "✗ 失败: " + (e instanceof Error ? e.message : String(e))
      );
    } finally {
      setRunning(null);
    }
  }

  return (
    <main className="flex-1">
      {/* 顶部导航 */}
      <div className="border-b border-line bg-white/60 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-6 md:px-8 py-4 flex items-center justify-between">
          <Link
            href="/"
            className="group inline-flex items-center gap-2 text-sm text-ink-2 hover:text-ink transition-colors"
          >
            <span className="transition-transform group-hover:-translate-x-0.5">
              ←
            </span>
            <span>返回信息流</span>
          </Link>
          <span className="font-serif text-base font-medium text-ink">
            纸读 · 设置
          </span>
        </div>
      </div>

      <article className="max-w-3xl mx-auto px-6 md:px-8 py-12 md:py-16 space-y-12">
        {/* 1. API Key */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            1. DeepSeek API Key
          </h2>
          <p className="text-sm text-ink-2 leading-relaxed">
            去{" "}
            <a
              href="https://platform.deepseek.com/api_keys"
              target="_blank"
              rel="noopener noreferrer"
              className="text-spark border-b border-dashed border-spark"
            >
              platform.deepseek.com
            </a>{" "}
            申请一把 key, 填进来即可. 所有解读都靠它.
          </p>
          <div className="flex gap-2">
            <input
              type={showKey ? "text" : "password"}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="sk-xxxxxxxxxxxx"
              className="flex-1 px-4 py-2.5 rounded-lg border border-line bg-white text-ink text-sm font-mono focus:outline-none focus:border-spark"
            />
            <button
              onClick={() => setShowKey((v) => !v)}
              className="px-3 py-2.5 rounded-lg border border-line bg-white text-ink-2 text-xs hover:bg-paper-2"
            >
              {showKey ? "隐藏" : "显示"}
            </button>
          </div>
        </section>

        {/* 2. arxiv 抓取配置 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            2. arxiv 抓取
          </h2>
          <div className="space-y-3">
            <label className="block">
              <span className="text-xs text-ink-3 uppercase tracking-wider">
                每次拉取数量 (batch_size)
              </span>
              <input
                type="number"
                min={1}
                max={50}
                value={batchSize}
                onChange={(e) => setBatchSize(Number(e.target.value))}
                className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-white text-ink text-sm focus:outline-none focus:border-spark"
              />
            </label>
            <label className="block">
              <span className="text-xs text-ink-3 uppercase tracking-wider">
                领域 (逗号分隔)
              </span>
              <input
                type="text"
                value={categories}
                onChange={(e) => setCategories(e.target.value)}
                placeholder="cs.AI, cs.CL, cs.CV, cs.LG, cs.MA, cs.NE, cs.RO, cs.SE, cs.SD, cs.HC, stat.ML, stat.AP, stat.TH, math.OC, math.ST, math.PR, physics.comp-ph, physics.data-an, q-bio.QM, q-bio.NC, econ.EM, q-fin.CP, q-fin.ST"
                className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-white text-ink text-sm font-mono focus:outline-none focus:border-spark"
              />
              <span className="text-[11px] text-ink-3 mt-1 block">
                默认: {DEFAULTS.arxivCategories.join(", ")} (留空使用默认, 每次拉取会随机选 3-5 个类别)
              </span>
            </label>
          </div>
        </section>

        {/* 读者画像 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            读者画像
          </h2>
          <p className="text-xs text-ink-3">
            填写后, LLM 会针对性地为你解读, 灵感和商业洞察会从你的角度出发.
          </p>
          <label className="block">
            <span className="text-xs text-ink-3 uppercase tracking-wider">
              我是干什么的
            </span>
            <input
              type="text"
              value={readerProfileInput}
              onChange={(e) => setReaderProfileInput(e.target.value)}
              placeholder="例如: 产品经理 / 后端工程师 / 投资人 / 学生"
              className="w-full mt-1 px-3 py-2 rounded-lg border border-line bg-white text-ink text-sm focus:outline-none focus:border-spark"
            />
          </label>
          <label className="block">
            <span className="text-xs text-ink-3 uppercase tracking-wider">
              我关心什么
            </span>
            <textarea
              value={readerInterestsInput}
              onChange={(e) => setReaderInterestsInput(e.target.value)}
              placeholder="例如: AI Agent 落地、SaaS 商业模式、新的人机交互方式"
              rows={3}
              className="w-full mt-1 px-3 py-2 rounded-lg border border-line bg-white text-ink text-sm focus:outline-none focus:border-spark resize-none"
            />
          </label>
        </section>

        {/* 真后台任务 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            真后台任务
          </h2>
          <p className="text-xs text-ink-3 leading-relaxed">
            App 关闭后仍能按间隔自动拉取新论文入库 (仅 metadata, 不跑 LLM 解读).
            解读会在你打开 App 时自动触发. Android 最小间隔 15 分钟.
          </p>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={bgFetchEnabled}
              onChange={(e) => setBgFetchEnabled(e.target.checked)}
              className="w-4 h-4 accent-spark"
            />
            <span className="text-sm text-ink-2">启用后台拉新</span>
          </label>
          <label className="block">
            <span className="text-xs text-ink-3 uppercase tracking-wider">
              间隔
            </span>
            <select
              value={bgFetchIntervalMin}
              onChange={(e) => setBgFetchIntervalMin(Number(e.target.value))}
              className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-white text-ink text-sm focus:outline-none focus:border-spark"
            >
              <option value={15}>15 分钟</option>
              <option value={60}>1 小时</option>
              <option value={180}>3 小时</option>
              <option value={360}>6 小时 (默认)</option>
              <option value={720}>12 小时</option>
            </select>
          </label>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={autoInterpretOnFg}
              onChange={(e) => setAutoInterpretOnFg(e.target.checked)}
              className="w-4 h-4 accent-spark"
            />
            <span className="text-sm text-ink-2">
              回到 App 时自动解读 pending (无需手动点)
            </span>
          </label>
          <div className="text-xs text-ink-3 pt-2">
            <p>后台状态: {bgFetchStatus || "查询中..."}</p>
          </div>
          <div className="text-xs text-spark/80 bg-spark/5 rounded-lg p-3 leading-relaxed">
            <p className="font-medium mb-1">⚠️ 国产手机必需设置</p>
            <p>为保证后台不被杀, 请到系统设置 → 应用管理 → 纸读:</p>
            <p>· 小米: 省电策略设为"无限制" + 开"自启动"</p>
            <p>· 华为: 启动管理 → 手动管理 → 全开</p>
            <p>· OPPO/vivo: 开"自启动"+"后台弹出界面"</p>
          </div>
        </section>

        {/* 定时调度 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            定时调度
          </h2>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={scheduleEnabled}
              onChange={(e) => setScheduleEnabled(e.target.checked)}
              className="w-4 h-4 accent-spark"
            />
            <span className="text-sm text-ink-2">启用定时任务</span>
          </label>
          <label className="block">
            <span className="text-xs text-ink-3 uppercase tracking-wider">
              间隔 (小时)
            </span>
            <input
              type="number"
              min={1}
              max={168}
              value={scheduleHours}
              onChange={(e) => setScheduleHours(Number(e.target.value))}
              className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-white text-ink text-sm focus:outline-none focus:border-spark"
            />
          </label>
          <div className="text-xs text-ink-3 pt-2">
            <p>状态: {schedulerStatus}</p>
            <p className="mt-1">
              上次执行: {lastRunText || "—"}
            </p>
          </div>
        </section>

        {/* 保存按钮 */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleSaveAll}
            disabled={saving}
            className="px-5 py-2.5 rounded-full bg-ink text-paper text-sm font-medium hover:bg-ink-2 transition-colors disabled:opacity-50"
          >
            {saving ? "保存中..." : "保存配置"}
          </button>
          {savedMsg && (
            <span className="text-xs text-mint font-medium">{savedMsg}</span>
          )}
        </div>

        {/* 4. 本地库存状态 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            本地库存
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-ink-3 uppercase tracking-wider">
                已解读
              </p>
              <p className="font-serif text-3xl font-medium text-mint mt-1">
                {doneCount === null ? "—" : doneCount}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-ink-3 uppercase tracking-wider">
                待解读
              </p>
              <p className="font-serif text-3xl font-medium text-spark mt-1">
                {pendingCount === null ? "—" : pendingCount}
              </p>
            </div>
          </div>
        </section>

        {/* 5. 操作 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            操作
          </h2>
          <p className="text-sm text-ink-2 leading-relaxed">
            需要先填好 API key 并点「保存配置」, 然后再执行下面的动作.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={runFetch}
              disabled={!!running}
              className="px-4 py-2 rounded-full border border-line bg-white text-ink text-xs font-medium hover:bg-paper-2 transition-colors disabled:opacity-50"
            >
              {running === "fetch" ? "拉取中..." : "拉最新论文入库"}
            </button>
            <button
              onClick={runInterpret}
              disabled={!!running}
              className="px-4 py-2 rounded-full border border-line bg-white text-ink text-xs font-medium hover:bg-paper-2 transition-colors disabled:opacity-50"
            >
              {running === "interpret" ? "解读中..." : `解读 pending (${pendingCount ?? 0} 篇)`}
            </button>
            <button
              onClick={runAuto}
              disabled={!!running}
              className="px-4 py-2 rounded-full bg-spark text-white text-xs font-medium hover:bg-spark/90 transition-colors disabled:opacity-50"
            >
              {running === "auto" ? "执行中..." : "一键拉取 + 解读"}
            </button>
            <button
              onClick={runSchedulerNow}
              disabled={!!running}
              className="px-4 py-2 rounded-full border border-line bg-white text-ink text-xs font-medium hover:bg-paper-2 transition-colors disabled:opacity-50"
            >
              {running === "scheduler" ? "执行中..." : "触发定时任务"}
            </button>
          </div>

          <div className="flex gap-2 pt-2">
            <input
              type="text"
              value={arxivIdInput}
              onChange={(e) => setArxivIdInput(e.target.value)}
              placeholder="单篇 arxiv id, 例如 2401.12345"
              className="flex-1 px-4 py-2 rounded-lg border border-line bg-white text-ink text-sm font-mono focus:outline-none focus:border-spark"
            />
            <button
              onClick={runOne}
              disabled={!!running}
              className="px-4 py-2 rounded-full bg-ink text-paper text-xs font-medium hover:bg-ink-2 transition-colors disabled:opacity-50"
            >
              {running === "one" ? "处理中..." : "处理这一篇"}
            </button>
          </div>

          {runLog && (
            <pre className="mt-4 p-4 rounded-lg bg-ink/5 border border-line text-xs font-mono text-ink-2 whitespace-pre-wrap max-h-72 overflow-y-auto">
              {runLog}
            </pre>
          )}
        </section>

        <footer className="border-t border-line pt-6 text-xs text-ink-3">
          <p>
            配置和解读都保存在设备本地 (Capacitor Preferences + SQLite).
          </p>
        </footer>
      </article>
    </main>
  );
}
