"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  getConfig,
  getApiKey,
  setApiKey,
  setConfig,
  hasApiKey,
  DEFAULTS,
  MODEL_PRESETS,
  type AppConfig,
} from "@/lib/backend/config";
import { initDb, countPapers } from "@/lib/backend/db";
import { cmdAuto, cmdFetch, cmdInterpret, processOne } from "@/lib/backend/ingest";

export default function SettingsPage() {
  const [config, setConfigState] = useState<AppConfig | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [savedMsg, setSavedMsg] = useState<
    { type: "success" | "error" | "warn"; text: string } | null
  >(null);

  // 编辑中的临时配置
  const [modelInput, setModelInput] = useState(DEFAULTS.deepseekModel);
  const [batchSize, setBatchSize] = useState(DEFAULTS.arxivBatchSize);
  const [categories, setCategories] = useState(
    DEFAULTS.arxivCategories.join(", ")
  );
  const [readerProfileInput, setReaderProfileInput] = useState("");
  const [readerInterestsInput, setReaderInterestsInput] = useState("");
  // 解读风格
  const [styleInput, setStyleInput] = useState<
    "douyin" | "tech" | "academic"
  >("douyin");
  // 内容来源
  const [sourcesInput, setSourcesInput] = useState<
    Array<"arxiv" | "hackernews">
  >(["arxiv"]);
  // 定时调度 (原"真后台任务", 合并了原"定时调度"区块)
  const [bgFetchEnabled, setBgFetchEnabled] = useState(true);
  const [bgFetchIntervalMin, setBgFetchIntervalMin] = useState(360);
  const [autoInterpretOnFg, setAutoInterpretOnFg] = useState(true);
  const [bgFetchStatus, setBgFetchStatus] = useState<string>("");
  // 外观: 深色模式
  const [themeModeInput, setThemeModeInput] = useState<
    "system" | "light" | "dark"
  >("system");

  // 统计
  const [doneCount, setDoneCount] = useState<number | null>(null);
  const [pendingCount, setPendingCount] = useState<number | null>(null);

  // 运行 ingest 的状态
  const [running, setRunning] = useState<
    null | "fetch" | "interpret" | "auto" | "one"
  >(null);
  const [runLog, setRunLog] = useState<string>("");
  const [arxivIdInput, setArxivIdInput] = useState("");
  // 备份
  const [backingUp, setBackingUp] = useState(false);
  const [importing, setImporting] = useState(false);
  const [backupMsg, setBackupMsg] = useState<{
    type: "success" | "error" | "warn";
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (async () => {
      const cfg = await getConfig();
      setConfigState(cfg);
      setApiKeyInput(cfg.deepseekApiKey);
      setModelInput(cfg.deepseekModel);
      setBatchSize(cfg.arxivBatchSize);
      setCategories(cfg.arxivCategories.join(", "));
      setReaderProfileInput(cfg.readerProfile || "");
      setReaderInterestsInput(cfg.readerInterests || "");
      setStyleInput(cfg.interpretationStyle);
      setSourcesInput(cfg.sources);
      setBgFetchEnabled(cfg.backgroundFetchEnabled);
      setBgFetchIntervalMin(cfg.backgroundFetchIntervalMin);
      setAutoInterpretOnFg(cfg.autoInterpretOnForeground);
      setThemeModeInput(cfg.themeMode);

      // 加载定时调度状态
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
    })();
  }, []);

  async function handleSaveAll() {
    setSaving(true);
    setSavedMsg(null);
    try {
      const newKey = apiKeyInput.trim();
      const currentKey = await getApiKey();
      // key 有变化时先校验 (不消耗 token, 走 /models 端点, 按所选模型路由)
      let keyValidation: "ok" | "invalid" | "network" | "skipped" = "skipped";
      if (newKey && newKey !== currentKey) {
        setValidating(true);
        const { validateApiKey } = await import("@/lib/backend/llm");
        keyValidation = await validateApiKey(newKey, modelInput);
        setValidating(false);
        if (keyValidation === "invalid") {
          setSavedMsg({ type: "error", text: "API Key 无效，请检查后重试" });
          return;
        }
      }
      await setApiKey(newKey);
      await setConfig({
        deepseekModel: modelInput,
        arxivBatchSize: Number(batchSize) || DEFAULTS.arxivBatchSize,
        arxivCategories: categories
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        readerProfile: readerProfileInput,
        readerInterests: readerInterestsInput,
        backgroundFetchEnabled: bgFetchEnabled,
        backgroundFetchIntervalMin: Number(bgFetchIntervalMin) || 360,
        autoInterpretOnForeground: autoInterpretOnFg,
        themeMode: themeModeInput,
        interpretationStyle: styleInput,
        sources: sourcesInput,
      });
      // 立即应用深色模式 (不用等重启)
      try {
        const { applyTheme } = await import("@/lib/theme");
        applyTheme(themeModeInput);
      } catch {
        // ignore
      }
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
      if (keyValidation === "network") {
        setSavedMsg({ type: "warn", text: "无法验证 Key（网络问题），已保存，可在拉新时验证" });
      } else {
        setSavedMsg({ type: "success", text: "已保存" });
      }
    } catch (e) {
      setSavedMsg({
        type: "error",
        text: "保存失败: " + (e instanceof Error ? e.message : String(e)),
      });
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
      // 手动触发: forceFetch=true 绕过 30 分钟抓取间隔
      const r = await cmdAuto(true);
      const srcLabel = (r.source || "")
        .split("+")
        .map((s) =>
          s === "hackernews" ? "Hacker News" : s === "arxiv" ? "arXiv" : s
        )
        .join(" + ");
      const skippedHint = r.fetchSkippedReason
        ? ` (抓取跳过: ${r.fetchSkippedReason})`
        : "";
      appendLog(
        `✓ 完成: 已解读从 ${r.before} → ${r.after} (新增 ${r.after - r.before} 篇${srcLabel ? " · 来源 " + srcLabel : ""}${skippedHint})`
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

  /** 导出备份 (写入本地文件 → 调起系统分享) */
  async function runExport() {
    if (backingUp) return;
    setBackingUp(true);
    setBackupMsg(null);
    try {
      const { exportBackup } = await import("@/lib/backend/backup");
      const r = await exportBackup();
      setBackupMsg({
        type: "success",
        text:
          r.mode === "shared"
            ? `已生成备份 (${r.count} 篇论文), 请在分享面板选择保存位置`
            : `已下载 ${r.filename} (${r.count} 篇论文)`,
      });
    } catch (e) {
      setBackupMsg({
        type: "error",
        text: "导出失败: " + (e instanceof Error ? e.message : String(e)),
      });
    } finally {
      setBackingUp(false);
    }
  }

  /** 选择备份文件 → 导入恢复 */
  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // 允许重复选择同一文件
    if (!file) return;
    if (!confirm("导入会合并备份数据, 本地同名论文会被备份覆盖. 确定导入吗?")) return;
    setImporting(true);
    setBackupMsg(null);
    try {
      const { importBackup } = await import("@/lib/backend/backup");
      const r = await importBackup(file);
      setBackupMsg({
        type: "success",
        text: `导入完成: 论文 ${r.papers} 篇, 收藏 ${r.favorites} 条, 进度 ${r.progress} 条`,
      });
      await refreshCounts();
    } catch (e) {
      setBackupMsg({
        type: "error",
        text: "导入失败: " + (e instanceof Error ? e.message : String(e)),
      });
    } finally {
      setImporting(false);
    }
  }

  return (
    <main className="flex-1">
      {/* 顶部导航 */}
      <div className="border-b border-line sticky top-0 z-10 bg-card">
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
            1. API Key
          </h2>
          <p className="text-sm text-ink-2 leading-relaxed">
            填所选模型的 API Key: DeepSeek 去{" "}
            <a
              href="https://platform.deepseek.com/api_keys"
              target="_blank"
              rel="noopener noreferrer"
              className="text-spark border-b border-dashed border-spark"
            >
              platform.deepseek.com
            </a>
            , GLM 去{" "}
            <a
              href="https://open.bigmodel.cn"
              target="_blank"
              rel="noopener noreferrer"
              className="text-spark border-b border-dashed border-spark"
            >
              open.bigmodel.cn
            </a>
            . 所有解读都靠它.
          </p>
          <div className="flex gap-2">
            <input
              type={showKey ? "text" : "password"}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="sk-xxxxxxxxxxxx"
              className="flex-1 px-4 py-2.5 rounded-lg border border-line bg-card text-ink text-sm font-mono focus:outline-none focus:border-spark"
            />
            <button
              onClick={() => setShowKey((v) => !v)}
              className="px-3 py-2.5 rounded-lg border border-line bg-card text-ink-2 text-xs hover:bg-paper-2"
            >
              {showKey ? "隐藏" : "显示"}
            </button>
          </div>
        </section>

        {/* 1.5 模型选择 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            LLM 模型
          </h2>
          <p className="text-xs text-ink-3 leading-relaxed">
            选择生成解读用的模型. DeepSeek 用同一个 API Key;
            GLM-4-Flash 是智谱的免费模型, 需要去{" "}
            <a
              href="https://open.bigmodel.cn"
              target="_blank"
              rel="noopener noreferrer"
              className="text-spark border-b border-dashed border-spark"
            >
              open.bigmodel.cn
            </a>{" "}
            申请单独的 API Key.
          </p>
          <label className="block">
            <span className="text-xs text-ink-3 uppercase tracking-wider">
              模型
            </span>
            <select
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-card text-ink text-sm focus:outline-none focus:border-spark"
            >
              {MODEL_PRESETS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {m.note}
                </option>
              ))}
            </select>
          </label>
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
                className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-card text-ink text-sm focus:outline-none focus:border-spark"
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
                className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-card text-ink text-sm font-mono focus:outline-none focus:border-spark"
              />
              <span className="text-[11px] text-ink-3 mt-1 block">
                默认: {DEFAULTS.arxivCategories.join(", ")} (留空使用默认, 每次拉取会随机选 3-5 个类别)
              </span>
            </label>
          </div>
        </section>

        {/* 2.5 内容来源 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            内容来源
          </h2>
          <p className="text-xs text-ink-3 leading-relaxed">
            每次"拉新"会轮换到一个已勾选的来源. Hacker News 是技术圈热帖
            (文章/论文/产品发布), 没有 PDF, 解读基于标题和热度生成.
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                {
                  key: "arxiv",
                  label: "arXiv 论文",
                  desc: "学术论文, 支持 PDF 原文",
                },
                {
                  key: "hackernews",
                  label: "Hacker News",
                  desc: "技术热帖",
                },
              ] as const
            ).map((opt) => {
              const checked = sourcesInput.includes(opt.key);
              return (
                <button
                  key={opt.key}
                  onClick={() =>
                    setSourcesInput((prev) =>
                      checked
                        ? prev.filter((s) => s !== opt.key)
                        : [...prev, opt.key]
                    )
                  }
                  className={`px-4 py-2 rounded-full text-xs font-medium transition-colors ${
                    checked
                      ? "bg-ink text-paper"
                      : "border border-line bg-card text-ink-2 hover:bg-paper-2"
                  }`}
                >
                  {checked ? "✓ " : ""}
                  {opt.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-ink-3">
            当前: {sourcesInput.length === 0 ? "(未勾选, 将默认只抓 arXiv)" : sourcesInput.join(" + ")}
          </p>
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
              className="w-full mt-1 px-3 py-2 rounded-lg border border-line bg-card text-ink text-sm focus:outline-none focus:border-spark"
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
              className="w-full mt-1 px-3 py-2 rounded-lg border border-line bg-card text-ink text-sm focus:outline-none focus:border-spark resize-none"
            />
          </label>
        </section>

        {/* 解读风格 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            解读风格
          </h2>
          <p className="text-xs text-ink-3 leading-relaxed">
            决定新解读的写法. 已生成的解读不变, 点详情页"重新解读"会用新风格重写.
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: "douyin", label: "抖音版", desc: "给普通人, 灵感+商业洞察" },
                { key: "tech", label: "技术版", desc: "给工程师, 架构/方法/数据" },
                { key: "academic", label: "学术版", desc: "给研究者, 严谨客观" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                onClick={() => setStyleInput(opt.key)}
                className={`px-4 py-2 rounded-full text-xs font-medium transition-colors ${
                  styleInput === opt.key
                    ? "bg-ink text-paper"
                    : "border border-line bg-card text-ink-2 hover:bg-paper-2"
                }`}
                title={opt.desc}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-ink-3">
            当前:{" "}
            {
              {
                douyin: "抖音版 — 生活类比 + 灵感 + 商业洞察",
                tech: "技术版 — 架构/方法/数据 + 工程取舍",
                academic: "学术版 — 贡献/实验/局限, 客观严谨",
              }[styleInput]
            }
          </p>
        </section>

        {/* 外观 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">外观</h2>
          <p className="text-xs text-ink-3">
            选择深色模式, 夜间读论文更护眼. 跟随系统 = 手机系统切深色时自动跟随.
          </p>
          <div className="flex gap-2">
            {(
              [
                { key: "system", label: "跟随系统" },
                { key: "light", label: "浅色" },
                { key: "dark", label: "深色" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                onClick={() => setThemeModeInput(opt.key)}
                className={`px-4 py-2 rounded-full text-xs font-medium transition-colors ${
                  themeModeInput === opt.key
                    ? "bg-ink text-paper"
                    : "border border-line bg-card text-ink-2 hover:bg-paper-2"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* 定时调度 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            定时调度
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
              className="mt-1 w-full px-4 py-2.5 rounded-lg border border-line bg-card text-ink text-sm focus:outline-none focus:border-spark"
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
            <p>状态: {bgFetchStatus || "查询中..."}</p>
          </div>
          <div className="text-xs text-spark/80 bg-spark/5 rounded-lg p-3 leading-relaxed">
            <p className="font-medium mb-1">⚠️ 国产手机必需设置</p>
            <p>为保证后台不被杀, 请到系统设置 → 应用管理 → 纸读:</p>
            <p>· 小米: 省电策略设为"无限制" + 开"自启动"</p>
            <p>· 华为: 启动管理 → 手动管理 → 全开</p>
            <p>· OPPO/vivo: 开"自启动"+"后台弹出界面"</p>
          </div>
        </section>

        {/* 保存按钮 */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleSaveAll}
            disabled={saving}
            className="px-5 py-2.5 rounded-full bg-ink text-paper text-sm font-medium hover:bg-ink-2 transition-colors disabled:opacity-50"
          >
            {validating ? "验证中..." : saving ? "保存中..." : "保存配置"}
          </button>
          {savedMsg && (
            <span
              className={`text-xs font-medium ${
                savedMsg.type === "error"
                  ? "text-red-500"
                  : savedMsg.type === "warn"
                  ? "text-amber-500"
                  : "text-mint"
              }`}
            >
              {savedMsg.text}
            </span>
          )}
        </div>

        {/* 4. 本地库存状态 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            本地库存
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-line bg-card p-4">
              <p className="text-xs text-ink-3 uppercase tracking-wider">
                已解读
              </p>
              <p className="font-serif text-3xl font-medium text-mint mt-1">
                {doneCount === null ? "—" : doneCount}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-card p-4">
              <p className="text-xs text-ink-3 uppercase tracking-wider">
                待解读
              </p>
              <p className="font-serif text-3xl font-medium text-spark mt-1">
                {pendingCount === null ? "—" : pendingCount}
              </p>
            </div>
          </div>
        </section>

        {/* 5. 数据备份 */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            数据备份
          </h2>
          <p className="text-xs text-ink-3 leading-relaxed">
            所有数据存在手机本地, 换机 / 卸载会丢失. 建议定期导出备份.
            导出会生成 JSON 备份文件, 可分享到微信 / 网盘保存;
            导入时同名论文会被备份数据覆盖.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={runExport}
              disabled={backingUp || importing}
              className="px-4 py-2 rounded-full bg-ink text-paper text-xs font-medium hover:bg-ink-2 transition-colors disabled:opacity-50"
            >
              {backingUp ? "导出中..." : "⬆ 导出备份"}
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={backingUp || importing}
              className="px-4 py-2 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors disabled:opacity-50"
            >
              {importing ? "导入中..." : "⬇ 导入备份"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportFile}
            />
          </div>
          {backupMsg && (
            <p
              className={`text-xs font-medium ${
                backupMsg.type === "error"
                  ? "text-red-500"
                  : backupMsg.type === "warn"
                  ? "text-amber-500"
                  : "text-mint"
              }`}
            >
              {backupMsg.text}
            </p>
          )}
        </section>

        {/* 6. 操作 */}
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
              className="px-4 py-2 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors disabled:opacity-50"
            >
              {running === "fetch" ? "拉取中..." : "拉最新论文入库"}
            </button>
            <button
              onClick={runInterpret}
              disabled={!!running}
              className="px-4 py-2 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors disabled:opacity-50"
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
          </div>

          <div className="flex gap-2 pt-2">
            <input
              type="text"
              value={arxivIdInput}
              onChange={(e) => setArxivIdInput(e.target.value)}
              placeholder="单篇 arxiv id, 例如 2401.12345"
              className="flex-1 px-4 py-2 rounded-lg border border-line bg-card text-ink text-sm font-mono focus:outline-none focus:border-spark"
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
