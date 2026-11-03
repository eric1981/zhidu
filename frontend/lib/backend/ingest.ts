/**
 * 批处理: 从 arxiv 拉最新论文入库 + 为 pending 论文生成解读
 *
 * 移植自 Python 端 backend/scripts/ingest.py
 * 用法 (在前端调用):
 *   cmdFetch()                 - 拉最新论文入库
 *   cmdInterpret(limit=10)     - 为 pending 论文生成解读
 *   cmdAuto()                  - fetch + interpret 一键执行
 *   processOne(arxivId, force) - 单篇处理
 */
import {
  initDb,
  upsertPaper,
  setInterpretation,
  setStatus,
  listPending,
  listPapers,
  getPaper,
  countPapers,
} from './db';
import {
  fetchPaper,
  searchLatest,
  truncateForLlm,
  downloadAndExtractPdf,
} from './arxiv';
import { buildMessages } from './prompts';
import { generateInterpretation } from './llm';
import { getConfig } from './config';
import { Preferences } from '@capacitor/preferences';
import type { Paper } from '@/lib/types';
import { runResearchAgent } from './researchAgent';
import {
  chooseSourceByTaste,
  loadTasteProfile,
  selectCategoriesByTaste,
} from './userProfile';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- 自动抓取 meta 的前置检查 (防止频繁抓取 + 积压) ----
const KEY_LAST_FETCH_META = 'last_fetch_meta_ts';
// 距上次抓取 meta < 此值则跳过 (30 分钟)
const FETCH_META_MIN_INTERVAL_MS = 30 * 60 * 1000;
// pending 积压 >= 此值则跳过抓取, 优先解读现有积压
const FETCH_META_BACKLOG_THRESHOLD = 20;

// ---- 多来源轮换: 记录上次用的来源, 下次选不同的 (交替, 保证每次都能换到) ----
const KEY_LAST_SOURCE = 'last_fetch_source';

async function pickSource(sources: string[]): Promise<string> {
  if (sources.length <= 1) return sources[0];
  const profile = await loadTasteProfile().catch(() => null);
  const { value: last } = await Preferences.get({ key: KEY_LAST_SOURCE });
  const next = profile
    ? chooseSourceByTaste(sources, profile, last || undefined)
    : sources.find((s) => s !== last) || sources[0];
  await Preferences.set({ key: KEY_LAST_SOURCE, value: next });
  return next;
}

/**
 * 拉最新内容入库 (只 metadata, 不下载 PDF / 正文).
 * 多来源策略: 勾选多个来源时, 每次轮换到一个不同来源, 拉满本次 batch.
 * 对应 Python cmd_fetch.
 */
export async function cmdFetch(): Promise<{
  newCount: number;
  total: number;
  source: string;
}> {
  await initDb();
  const cfg = await getConfig();

  // 查所有已存在的 arxiv_id, 用于跳过
  const existingPapers = await listPapers({ status: null, limit: 10000 });
  const existingIds = new Set(existingPapers.map((p) => p.arxiv_id));

  const sources = cfg.sources && cfg.sources.length > 0 ? cfg.sources : ['arxiv'];
  const source = await pickSource(sources);
  let papers: Paper[];
  if (source === 'hackernews') {
    const { fetchHnTop } = await import('./sources/hackernews');
    papers = await fetchHnTop(cfg.arxivBatchSize, existingIds);
  } else {
    // arxiv: 多拉一些跳过已存在的, 确保尽量找到 batch 篇新内容.
    const fetchLimit = cfg.arxivBatchSize + existingIds.size;
    const profile = await loadTasteProfile().catch(() => null);
    const categories = profile
      ? selectCategoriesByTaste(cfg.arxivCategories, profile)
      : cfg.arxivCategories;
    console.log(`[fetch] agent 偏好类别: ${categories.join(', ')}`);
    const metas = await searchLatest(categories, fetchLimit);
    papers = metas.map((m) => ({
      ...m,
      source: 'arxiv' as const,
      interpretation: null,
      status: 'pending' as const,
    }));
  }

  let newCount = 0;
  for (const p of papers) {
    if (newCount >= cfg.arxivBatchSize) break;
    if (existingIds.has(p.arxiv_id)) {
      console.log(`  [skip] ${p.arxiv_id} 已存在`);
      continue;
    }
    await upsertPaper(p);
    newCount += 1;
    existingIds.add(p.arxiv_id); // 防止同一次拉取里重复
    console.log(`  [new] [${p.source}] ${p.arxiv_id} ${p.title.slice(0, 60)}`);
  }
  console.log(
    `完成: 新增 ${newCount} 篇 (来源 ${source}), 共检查 ${papers.length} 篇`
  );
  return { newCount, total: papers.length, source };
}

/**
 * 自动抓取 meta 的前置检查 + 执行.
 *
 * 规则 (任一命中即跳过抓取):
 * 1. 距上次抓取 meta < 30 分钟 — 防止 app 频繁打开/前后台切换时重复抓
 * 2. pending (待解读) 积压 >= 20 篇 — 优先解读现有积压, 不继续堆 meta
 *
 * 用于: cmdAuto / 后台任务 / 启动补跑等自动场景.
 * 用户手动触发 (首页按钮/设置页一键) 传 forceFetch=true 绕过间隔与积压检查,
 * 让"勾选了 HN 但拉不到"这类场景能立刻拉到.
 */
export async function maybeFetchMeta(forceFetch = false): Promise<{
  skipped: boolean;
  reason?: string;
  newCount: number;
  total: number;
  source?: string;
}> {
  // forceFetch: 用户手动拉取, 不检查间隔和积压, 直接抓
  if (!forceFetch) {
    // 1. 时间间隔检查
    const { value: lastTsStr } = await Preferences.get({ key: KEY_LAST_FETCH_META });
    const lastTs = Number(lastTsStr);
    const elapsed = Date.now() - (Number.isFinite(lastTs) && lastTs > 0 ? lastTs : 0);
    if (elapsed < FETCH_META_MIN_INTERVAL_MS) {
      const mins = Math.round(elapsed / 60000);
      const reason = `距上次抓取 ${mins} 分钟 (< ${FETCH_META_MIN_INTERVAL_MS / 60000} 分钟), 跳过`;
      console.log(`[fetch] ${reason}`);
      return { skipped: true, reason, newCount: 0, total: 0 };
    }

    // 2. 积压检查
    const pendingCount = await countPapers('pending');
    if (pendingCount >= FETCH_META_BACKLOG_THRESHOLD) {
      const reason = `积压 ${pendingCount} 篇待解读 (>= ${FETCH_META_BACKLOG_THRESHOLD}), 跳过抓取, 优先解读`;
      console.log(`[fetch] ${reason}`);
      // 首次跳过时记时间戳 (若已存在则保留, 让 30 分钟倒计时继续).
      // 不刷新已有时间戳: 避免每次跳过都重置倒计时 → 永远到不了 30 分钟 → 永远不抓取.
      // 记首次时间戳: 避免没有时间戳时每次打开都通过时间检查又进入积压跳过的循环 (原震荡根因).
      if (!lastTsStr) {
        await Preferences.set({ key: KEY_LAST_FETCH_META, value: String(Date.now()) });
      }
      return { skipped: true, reason, newCount: 0, total: 0 };
    }
  }

  // 3. 执行抓取
  const result = await cmdFetch();
  await Preferences.set({ key: KEY_LAST_FETCH_META, value: String(Date.now()) });
  return { skipped: false, newCount: result.newCount, total: result.total, source: result.source };
}

/**
 * 为 pending 论文生成解读.
 * 对应 Python cmd_interpret.
 * per-paper 容错: 单篇失败不中断, 最终返回统计.
 *
 * 用 _interpretRunning 锁防重叠: cmdAuto / 前台消化 maybeAutoInterpret /
 * 设置页手动触发, 都通过这个锁互斥, 避免同时跑两份 cmdInterpret.
 */
let _interpretRunning = false;
export function isInterpretRunning(): boolean {
  return _interpretRunning;
}

export async function cmdInterpret(limit = 10): Promise<{
  total: number;
  success: number;
  failed: number;
  errors: string[];
}> {
  if (_interpretRunning) {
    console.log('[interpret] 已在跑, 跳过');
    return { total: 0, success: 0, failed: 0, errors: [] };
  }
  _interpretRunning = true;
  try {
    await initDb();
    const pending = await listPending(limit);
    if (pending.length === 0) {
      console.log('没有待解读的论文');
      return { total: 0, success: 0, failed: 0, errors: [] };
    }
    console.log(`开始解读 ${pending.length} 篇...`);
    let success = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const p of pending) {
      try {
        await processOne(p.arxiv_id);
        success += 1;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`[${p.arxiv_id}] ${msg}`);
        failed += 1;
        console.error(`[${p.arxiv_id}] 解读失败:`, msg);
      }
      await sleep(3500); // arxiv 要求 ≤1 req/3s
    }
    console.log(`解读完成: 成功 ${success}, 失败 ${failed}`);
    return { total: pending.length, success, failed, errors };
  } finally {
    _interpretRunning = false;
  }
}

/**
 * 一键执行: fetch + interpret.
 * 对应 Python cmd_auto.
 * @param forceFetch 手动触发时传 true, 绕过 30 分钟抓取间隔 (自动场景默认 false)
 */
export async function cmdAuto(forceFetch = false): Promise<{
  before: number;
  after: number;
  newCount: number;
  failedCount: number;
  errors: string[];
  source?: string;
  fetchSkippedReason?: string;
}> {
  await initDb();
  const before = await countPapers('done');
  console.log(`[auto] 开始, 当前已解读 ${before} 篇`);

  // fetch 阶段: 带积压 + 间隔检查 (手动触发 forceFetch 绕过; 跳过时 newCount=0, 不影响后续 interpret)
  const fetchResult = await maybeFetchMeta(forceFetch);
  if (fetchResult.skipped) {
    console.log(`[auto] 抓取跳过: ${fetchResult.reason}`);
  }

  // interpret 阶段: 复用 cmdInterpret 的互斥锁, 避免和前台自动解读并发处理同一批.
  // 即使 fetch 跳过, 也要继续解读积压的 pending.
  const interpretationResult = await cmdInterpret(10);
  const errors = interpretationResult.errors;
  const failedCount = interpretationResult.failed;
  const pendingTotal = interpretationResult.total;

  const after = await countPapers('done');
  console.log(
    `[auto] 完成, 已解读 ${after} 篇 (新增 ${after - before}, 失败 ${failedCount})`
  );

  // 全部失败时抛错, 让前端能看到
  if (pendingTotal > 0 && after === before && failedCount > 0) {
    throw new Error(
      `${pendingTotal} 篇全部失败. 首个错误: ${errors[0] || '未知'}`
    );
  }

  return {
    before,
    after,
    newCount: fetchResult.newCount,
    failedCount,
    errors,
    source: fetchResult.source,
    fetchSkippedReason: fetchResult.skipped ? fetchResult.reason : undefined,
  };
}

/**
 * 拉取单篇论文 + 生成解读 + 写库.
 * 对应 Python process_one.
 *
 * 优化: metadata 优先从 DB 读 (cmdFetch 已入库), 避免重复请求 arxiv.
 * 只下载 PDF (1 个 arxiv 请求). 仅当 DB 里没有这篇时才回退到 fetchPaper.
 */
export async function processOne(
  arxivId: string,
  force = false
): Promise<void> {
  try {
    await setStatus(arxivId, 'processing');

    // 优先从 DB 读 metadata (cmdFetch 已入库), 避免重复请求
    let paperMeta = await getPaper(arxivId);
    let full_text: string;
    if (paperMeta) {
      // arxiv 论文下载 PDF 提取正文; 其他来源 (HN 等) 无正文, 基于摘要解读
      if (paperMeta.source === 'arxiv') {
        console.log(`[${arxivId}] 从 DB 读 metadata, 下载 PDF...`);
        full_text = await downloadAndExtractPdf(paperMeta.pdf_url);
      } else {
        console.log(`[${arxivId}] 非 arxiv 来源, 跳过 PDF, 基于摘要解读`);
        full_text = '';
      }
    } else {
      // DB 里没有 (极端情况, 比如单独调用 processOne): 回退到完整拉取
      console.log(`[${arxivId}] DB 无记录, 完整拉取...`);
      const full = await fetchPaper(arxivId);
      const { full_text: ft, ...meta } = full;
      full_text = ft;
      paperMeta = meta as Paper;
      await upsertPaper(meta as Paper);
      await setStatus(arxivId, 'processing');
    }

    console.log(`[${arxivId}] 生成解读...`);
    const cfg = await getConfig();
    const body = truncateForLlm(full_text, paperMeta.abstract);
    const interpretation = await (async () => {
      try {
        const r = await runResearchAgent(paperMeta, body);
        return r.interpretation;
      } catch (agentError) {
        console.warn(`[${arxivId}] agent 失败, 回退旧 prompt:`, agentError);
        const messages = buildMessages(
          paperMeta,
          body,
          cfg.readerProfile,
          cfg.readerInterests,
          cfg.interpretationStyle
        );
        return await generateInterpretation(
          messages,
          cfg.deepseekApiKey,
          cfg.deepseekModel
        );
      }
    })();

    await setInterpretation(arxivId, interpretation);
    console.log(`[${arxivId}] 完成 ✓`);
    console.log(`  钩子: ${interpretation.slice(0, 80)}...`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[${arxivId}] 失败:`, msg);
    await setStatus(arxivId, 'failed', msg);
    throw new Error(`[${arxivId}] ${msg}`);
  }
}
