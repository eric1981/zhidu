/**
 * arxiv 论文拉取: metadata + PDF 文本提取
 *
 * 移植自 Python 端 backend/app/paper_fetch.py
 * 用 @capacitor/http (CapacitorHttp) 绕过浏览器 CORS, 直连 arxiv API + 下载 PDF.
 * PDF 文本用 pdfjs-dist 提取 (替代 PyMuPDF).
 */
import { CapacitorHttp, HttpResponse } from '@capacitor/core';
import '@/lib/polyfills';
import type { Paper } from '@/lib/types';

const ARXIV_API = 'https://export.arxiv.org/api/query';

/** arxiv 元数据 (与 Python 端 paper_fetch.fetch_paper 一致) */
export interface ArxivPaperMeta {
  arxiv_id: string;
  title: string;
  authors: string[];
  abstract: string;
  categories: string[];
  published: string; // YYYY-MM-DD
  pdf_url: string;
}

export interface ArxivFullPaper extends ArxivPaperMeta {
  full_text: string;
}

/* --------------------------- 工具函数 --------------------------- */

/** 规范化 arxiv id: 抽取 2401.12345 或 2401.12345v3 */
export function normalizeArxivId(paperId: string): string {
  if (!paperId) throw new Error('空的 arxiv id');
  const m = paperId.match(/(\d{4}\.\d{4,5})(v\d+)?/);
  if (!m) throw new Error(`无法识别 arxiv id: ${paperId}`);
  return m[0];
}

/**
 * 截断长文, 尽量覆盖方法/实验/结果/局限等中间证据.
 * 旧实现只保留头尾, 很容易把论文最关键的实验段落丢掉.
 */
export function truncateForLlm(
  text: string,
  abstract: string,
  maxChars = 30000
): string {
  if (text.length <= maxChars) return text;
  if (!text) return abstract;

  const keywords = [
    'method',
    'approach',
    'model',
    'architecture',
    'experiment',
    'result',
    'evaluation',
    'ablation',
    'limitation',
    'conclusion',
    '方法',
    '实验',
    '结果',
    '评估',
    '消融',
    '局限',
    '结论',
  ];
  const lower = text.toLowerCase();
  const windowSize = Math.max(3500, Math.floor(maxChars / 6));
  const starts = new Set<number>([
    0,
    Math.floor(text.length * 0.18),
    Math.floor(text.length * 0.38),
    Math.floor(text.length * 0.58),
    Math.floor(text.length * 0.78),
    Math.max(0, text.length - windowSize),
  ]);

  for (const keyword of keywords) {
    const idx = lower.indexOf(keyword.toLowerCase());
    if (idx >= 0) {
      starts.add(Math.max(0, idx - Math.floor(windowSize * 0.25)));
    }
  }

  const orderedStarts = [...starts]
    .sort((a, b) => a - b)
    .filter(
      (start, index, all) =>
        index === 0 || start - all[index - 1] > Math.floor(windowSize * 0.45)
    );
  const chunks: string[] = [];
  let used = 0;
  for (const start of orderedStarts) {
    const remaining = maxChars - used;
    if (remaining <= 300) break;
    const chunk = text.slice(start, start + Math.min(windowSize, remaining));
    if (!chunk) continue;
    chunks.push(`[原文片段 ${chunks.length + 1}]\n${chunk}`);
    used += chunk.length + 20;
  }
  return chunks.join('\n\n[... 省略部分 ...]\n\n');
}

/* --------------------------- XML 解析 --------------------------- */

function textOf(el: Element | null | undefined, tag: string): string {
  return el?.getElementsByTagName(tag)?.[0]?.textContent?.trim() || '';
}

/** 把 entry 节点转成 ArxivPaperMeta */
function entryToMeta(entry: Element): ArxivPaperMeta {
  const ns = 'http://www.w3.org/2005/Atom';
  const rawId = entry.getElementsByTagName('id')[0]?.textContent?.trim() || '';
  // id 形如 http://arxiv.org/abs/2401.12345v2
  const arxiv_id = rawId.split('/abs/')[1] || rawId;
  const title = textOf(entry, 'title').replace(/\s+/g, ' ');
  const abstract = textOf(entry, 'summary').replace(/\s+/g, ' ');

  const authorEls = entry.getElementsByTagName('author');
  const authors: string[] = [];
  for (let i = 0; i < authorEls.length; i++) {
    const name = authorEls[i].getElementsByTagName('name')[0]?.textContent;
    if (name) authors.push(name.trim());
  }

  // arxiv 的 category 在 <category term="..."/> 里
  const categoryEls = entry.getElementsByTagName('category');
  const categories: string[] = [];
  for (let i = 0; i < categoryEls.length; i++) {
    const term = categoryEls[i].getAttribute('term');
    if (term) categories.push(term);
  }

  const publishedRaw =
    entry.getElementsByTagName('published')[0]?.textContent || '';
  const published = publishedRaw.slice(0, 10); // YYYY-MM-DD

  // pdf 链接: <link rel="related" type="application/pdf" href="..."/>
  let pdf_url = '';
  const linkEls = entry.getElementsByTagName('link');
  for (let i = 0; i < linkEls.length; i++) {
    const l = linkEls[i];
    const rel = l.getAttribute('rel');
    const type = l.getAttribute('type');
    const href = l.getAttribute('href') || '';
    if (type === 'application/pdf' && href) {
      pdf_url = href;
      break;
    }
    // 有些版本只有 title=pdf
    if (rel === 'related' && /\/pdf\//.test(href)) {
      pdf_url = href;
      break;
    }
  }
  if (!pdf_url) {
    pdf_url = `https://arxiv.org/pdf/${arxiv_id}`;
  }

  // 强制 https, 避免 Android cleartext 限制
  if (pdf_url.startsWith('http://')) {
    pdf_url = 'https://' + pdf_url.slice(7);
  }

  return {
    arxiv_id,
    title,
    authors,
    abstract,
    categories,
    published,
    pdf_url,
  };
}

/* --------------------------- HTTP 工具 --------------------------- */

// 伪装成普通浏览器 UA, 避免 arxiv 把机器人 UA 直接限速
const ARXIV_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 全局节流: arxiv 要求 ≤1 req/3s, 留更多余量到 4s (2026 年 arxiv 限流变严)
let _lastArxivCallTs = 0;
async function throttleArxiv() {
  const now = Date.now();
  const elapsed = now - _lastArxivCallTs;
  const minInterval = 4000;
  if (elapsed < minInterval) {
    const wait = minInterval - elapsed;
    console.log(`[arxiv] 节流等待 ${wait}ms`);
    await sleep(wait);
  }
  _lastArxivCallTs = Date.now();
}

// 429 退避间隔 (ms): 激进策略, 应对 2026 年 arxiv 限流误判
const RETRY_BACKOFF_MS = [10000, 30000, 60000, 120000];

/**
 * 调用 arxiv API, 遇 429 自动退避重试 (10s/30s/60s/120s).
 * 返回 XML 文本.
 *
 * 注: arxiv metadata API 没有真正的 fallback 端点 (cn.arxiv.org 已变 301 跳转,
 * xxx.itp.ac.cn 已挂, arxiv.org/api/query 是 302), 只能靠更长退避降低 429.
 */
async function callArxivApi(url: string): Promise<string> {
  let lastErr: unknown = null;
  const maxAttempts = RETRY_BACKOFF_MS.length;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await throttleArxiv();
    try {
      const res: HttpResponse = await CapacitorHttp.get({
        url,
        headers: { 'User-Agent': ARXIV_UA },
        responseType: 'text',
        connectTimeout: 15000,
        readTimeout: 60000,
      });
      if (res.status === 429) {
        // 优先读 Retry-After 头 (秒), 否则用退避表
        const retryAfter = res.headers?.['Retry-After'] || res.headers?.['retry-after'];
        let wait = RETRY_BACKOFF_MS[attempt];
        if (retryAfter) {
          const sec = Number(Array.isArray(retryAfter) ? retryAfter[0] : retryAfter);
          if (Number.isFinite(sec) && sec > 0) {
            wait = sec * 1000 + 1000; // 加 1s 余量
          }
        }
        console.warn(`[arxiv] 429 限速, ${wait}ms 后重试 (${attempt + 1}/${maxAttempts}) retry-after=${retryAfter}`);
        await sleep(wait);
        _lastArxivCallTs = 0; // 重置节流, 让下次 throttleArxiv 不再等待
        lastErr = new Error('arxiv API 限速 429, 请稍后再试');
        continue;
      }
      if (res.status >= 400) {
        throw new Error(`arxiv API 错误 ${res.status}`);
      }
      return typeof res.data === 'string' ? res.data : String(res.data || '');
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      // 非限速错误不重试
      if (!/429|timeout|TIMEDOUT/i.test(msg)) throw e;
      const wait = RETRY_BACKOFF_MS[attempt] || 120000;
      console.warn(`[arxiv] 异常 ${msg}, ${wait}ms 后重试 (${attempt + 1}/${maxAttempts})`);
      await sleep(wait);
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error(String(lastErr));
}

/* --------------------------- HTTP 拉取 --------------------------- */

/**
 * 从类别列表中随机选 n 个 (n 在 [min, max] 之间).
 * 用 Fisher-Yates 部分洗牌, 不修改原数组.
 */
function pickRandomCategories(
  categories: string[],
  min: number,
  max: number
): string[] {
  if (categories.length === 0) return [];
  if (categories.length <= min) return [...categories];
  // n 在 [min, max] 之间随机, 但不超过类别总数
  const n = Math.min(
    categories.length,
    min + Math.floor(Math.random() * (max - min + 1))
  );
  const arr = [...categories];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

/**
 * 拉取最新论文 metadata (不含正文).
 * 对应 Python search_latest.
 *
 * 随机轮换类别策略: 每次调用时从配置的类别列表中随机选 3-5 个类别,
 * 用 cat:cat1 OR cat:cat2 OR ... 拼接, 仍按 submittedDate desc 排序.
 * 这样每次拉取的是不同类别的最新论文, 实现"随机抓取"效果.
 */
export async function searchLatest(
  categories: string[],
  maxResults = 10
): Promise<ArxivPaperMeta[]> {
  console.log(
    `[fetch] 拉取最新论文: categories=${categories.join(',')} max=${maxResults}`
  );
  // 随机选 3-5 个类别, 实现随机抓取
  const selected = pickRandomCategories(categories, 3, 5);
  console.log(`[fetch] 随机选中类别: ${selected.join(', ')}`);
  const query = selected.map((c) => `cat:${c}`).join('+OR+');
  const url = `${ARXIV_API}?search_query=${query}&start=0&max_results=${maxResults}&sortBy=submittedDate&sortOrder=descending`;

  const xml = await callArxivApi(url);

  if (typeof DOMParser === 'undefined') {
    throw new Error('当前环境不支持 DOMParser, 无法解析 arxiv 返回');
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const entries = doc.getElementsByTagName('entry');
  const out: ArxivPaperMeta[] = [];
  for (let i = 0; i < entries.length; i++) {
    out.push(entryToMeta(entries[i]));
  }
  return out;
}

/**
 * 拉取单篇论文 metadata (按 id).
 * 对应 Python fetch_paper 的 metadata 部分.
 */
export async function fetchMeta(arxivId: string): Promise<ArxivPaperMeta> {
  const aid = normalizeArxivId(arxivId);
  console.log(`[fetch] 拉取 arxiv 论文 metadata: ${aid}`);

  const url = `${ARXIV_API}?id_list=${aid}`;
  const xml = await callArxivApi(url);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const entries = doc.getElementsByTagName('entry');
  if (entries.length === 0) {
    throw new Error(`arxiv 上找不到: ${aid}`);
  }
  return entryToMeta(entries[0]);
}

/**
 * 从 PDF URL 提取 arxiv id (用于构造 fallback URL).
 * 输入示例: https://arxiv.org/pdf/2401.12345 或 https://export.arxiv.org/pdf/2401.12345v2.pdf
 */
function extractArxivIdFromPdfUrl(url: string): string | null {
  const m = url.match(/\/pdf\/([^?#/]+?)(?:\.pdf)?(?:[?#].*)?$/);
  return m ? m[1] : null;
}

/**
 * 构造 PDF 下载的候选 URL 列表 (双域名 fallback).
 * arxiv.org 和 export.arxiv.org 走不同 Fastly CDN 节点, 限流阈值独立.
 */
function getPdfFallbackUrls(pdfUrl: string): string[] {
  const urls = [pdfUrl];
  const id = extractArxivIdFromPdfUrl(pdfUrl);
  if (id) {
    if (pdfUrl.includes('export.arxiv.org')) {
      urls.push(`https://arxiv.org/pdf/${id}`);
    } else {
      urls.push(`https://export.arxiv.org/pdf/${id}`);
    }
  }
  return urls;
}

/**
 * 下载 PDF 返回原始字节 (带双域名 fallback + 退避).
 * 供 解读 (提取文本) 和 内置 PDF 查看器 (渲染页面) 共用.
 */
export async function downloadPdfBytes(pdfUrl: string): Promise<Uint8Array> {
  const fallbackUrls = getPdfFallbackUrls(pdfUrl);
  console.log(`[fetch] 下载 PDF: ${pdfUrl} (fallback: ${fallbackUrls.length} 个 URL)`);

  let lastErr: unknown = null;
  for (let urlIdx = 0; urlIdx < fallbackUrls.length; urlIdx++) {
    const url = fallbackUrls[urlIdx];
    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        await throttleArxiv();
        const res: HttpResponse = await CapacitorHttp.get({
          url,
          headers: { 'User-Agent': ARXIV_UA },
          responseType: 'blob',
          connectTimeout: 15000,
          readTimeout: 300000,
        });
        if (res.status === 429) {
          const wait = 5000 * (attempt + 1) * (urlIdx + 1); // 5/10/10/20s
          console.warn(`[fetch] PDF ${url} 429, ${wait}ms 后重试`);
          await sleep(wait);
          _lastArxivCallTs = 0;
          throw new Error('PDF 下载被限速 429');
        }
        if (res.status >= 400) {
          throw new Error(`HTTP ${res.status}`);
        }
        // blob 模式下 res.data 是 base64 字符串
        const b64 = typeof res.data === 'string' ? res.data : '';
        if (!b64) {
          throw new Error('PDF 返回内容为空');
        }
        return base64ToBytes(b64);
      } catch (e) {
        lastErr = e;
        console.warn(`[fetch] PDF 下载失败 url=${url} attempt ${attempt + 1}/${maxAttempts}:`, e);
      }
    }
    // 当前 URL 重试耗尽, 切到下一个 fallback URL
    if (urlIdx < fallbackUrls.length - 1) {
      console.log(`[fetch] 切换到 fallback URL: ${fallbackUrls[urlIdx + 1]}`);
    }
  }
  throw new Error(`PDF 下载全部失败 (尝试 ${fallbackUrls.length} 个域名): ${String(lastErr)}`);
}

/**
 * 下载 PDF 并用 pdfjs-dist 提取文本.
 * 对应 Python _download_pdf + _extract_text_from_pdf.
 */
export async function downloadAndExtractPdf(
  pdfUrl: string
): Promise<string> {
  const bytes = await downloadPdfBytes(pdfUrl);
  const text = await extractTextFromPdfBytes(bytes);
  return cleanPdfText(text);
}

/**
 * 拉取单篇论文 metadata + PDF 全文.
 * 对应 Python fetch_paper.
 */
export async function fetchPaper(paperId: string): Promise<ArxivFullPaper> {
  const meta = await fetchMeta(paperId);
  const full_text = await downloadAndExtractPdf(meta.pdf_url);
  return { ...meta, full_text };
}

/* --------------------------- PDF 工具 --------------------------- */

function base64ToBytes(b64: string): Uint8Array {
  // 用 atob + Uint8Array, 兼容 Capacitor / 浏览器
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function cleanPdfText(raw: string): string {
  let text = raw;
  // 修复被换行截断的单词
  text = text.replace(/-\n(\w)/g, '$1');
  // 多个空格 / tab 合并
  text = text.replace(/[ \t]+/g, ' ');
  // 三个以上换行压成两个
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

let _pdfjsReady: Promise<typeof import('pdfjs-dist')> | null = null;

/** 加载 pdfjs (legacy build + 本地 worker). PDF 查看器也复用这个加载器. */
export async function getPdfjs() {
  if (!_pdfjsReady) {
    _pdfjsReady = (async () => {
      // v3.11.174: 不使用 ES2024 API, 兼容旧 Android WebView
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf');
      // worker 走本地 public/ (Next 静态导出会复制到 out/ 根, Capacitor webDir=out 可直接加载)
      // 必须用绝对路径 /pdf.worker.min.js: 相对路径在 /paper/pdf 这类子路由下
      // 会解析成 /paper/pdf.worker.min.js, 导致 "Cannot load script" 加载失败
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';
      return pdfjsLib;
    })();
  }
  return _pdfjsReady;
}

async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
  const pdfjsLib = await getPdfjs();
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;
  const parts: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const strings = content.items
      .map((it) => ('str' in it ? (it as { str: string }).str : ''))
      .join(' ');
    parts.push(strings);
  }
  try {
    await (pdf as { cleanup: () => Promise<unknown> }).cleanup();
  } catch {
    /* ignore */
  }
  return parts.join('\n');
}
