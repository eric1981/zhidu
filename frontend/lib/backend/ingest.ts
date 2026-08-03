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
import type { Paper } from '@/lib/types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 拉最新论文入库 (只 metadata, 不下载 PDF)
 * 对应 Python cmd_fetch.
 */
export async function cmdFetch(): Promise<{ newCount: number; total: number }> {
  await initDb();
  const cfg = await getConfig();

  // 查所有已存在的 arxiv_id, 用于跳过
  // (arxiv API 按 submittedDate desc 返回, 若只拉 batch_size 篇,
  //  最新那篇上次已入库, 第二次会 newCount=0. 这里多拉一些跳过旧的)
  const existingPapers = await listPapers({ status: null, limit: 10000 });
  const existingIds = new Set(existingPapers.map((p) => p.arxiv_id));

  // 多拉一些, 跳过已存在的, 直到够 batch_size 篇新的
  const fetchLimit = cfg.arxivBatchSize + existingIds.size;
  const papers = await searchLatest(cfg.arxivCategories, fetchLimit);

  let newCount = 0;
  for (const p of papers) {
    if (newCount >= cfg.arxivBatchSize) break;
    if (existingIds.has(p.arxiv_id)) {
      console.log(`  [skip] ${p.arxiv_id} 已存在`);
      continue;
    }
    await upsertPaper(p as Paper);
    newCount += 1;
    existingIds.add(p.arxiv_id); // 防止同一次拉取里重复
    console.log(`  [new] ${p.arxiv_id} ${p.title.slice(0, 60)}`);
  }
  console.log(`完成: 新增 ${newCount} 篇, 共检查 ${papers.length} 篇`);
  return { newCount, total: papers.length };
}

/**
 * 为 pending 论文生成解读.
 * 对应 Python cmd_interpret.
 * per-paper 容错: 单篇失败不中断, 最终返回统计.
 */
export async function cmdInterpret(limit = 10): Promise<{
  total: number;
  success: number;
  failed: number;
  errors: string[];
}> {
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
}

/**
 * 一键执行: fetch + interpret (定时任务用).
 * 对应 Python cmd_auto.
 */
export async function cmdAuto(): Promise<{
  before: number;
  after: number;
  newCount: number;
  failedCount: number;
  errors: string[];
}> {
  await initDb();
  const before = await countPapers('done');
  console.log(`[auto] 开始, 当前已解读 ${before} 篇`);

  const fetchResult = await cmdFetch();
  const pending = await listPending(10);
  console.log(`[auto] 待解读 ${pending.length} 篇`);

  const errors: string[] = [];
  let failedCount = 0;
  for (const p of pending) {
    try {
      await processOne(p.arxiv_id);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
      failedCount += 1;
    }
    await sleep(3500); // arxiv 要求 ≤1 req/3s
  }

  const after = await countPapers('done');
  console.log(
    `[auto] 完成, 已解读 ${after} 篇 (新增 ${after - before}, 失败 ${failedCount})`
  );

  // 全部失败时抛错, 让前端能看到
  if (pending.length > 0 && after === before && failedCount > 0) {
    throw new Error(
      `${pending.length} 篇全部失败. 首个错误: ${errors[0] || '未知'}`
    );
  }

  return {
    before,
    after,
    newCount: fetchResult.newCount,
    failedCount,
    errors,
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

    // 优先从 DB 读 metadata (cmdFetch 已入库), 避免重复请求 arxiv
    let paperMeta = await getPaper(arxivId);
    let full_text: string;
    if (paperMeta) {
      console.log(`[${arxivId}] 从 DB 读 metadata, 下载 PDF...`);
      full_text = await downloadAndExtractPdf(paperMeta.pdf_url);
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
    const messages = buildMessages(
      paperMeta,
      body,
      cfg.readerProfile,
      cfg.readerInterests
    );
    const interpretation = await generateInterpretation(
      messages,
      cfg.deepseekApiKey,
      cfg.deepseekModel
    );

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
