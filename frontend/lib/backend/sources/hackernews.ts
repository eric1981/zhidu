/**
 * Hacker News 抓取: 热门技术帖 (故事/文章/论文/产品发布) 入库.
 *
 * 用官方 Firebase API (无需 key):
 *   - https://hacker-news.firebaseio.com/v0/topstories.json  → 当前 Top 故事 id 列表
 *   - https://hacker-news.firebaseio.com/v0/item/{id}.json  → 单个故事详情
 *
 * 故事没有"正文/摘要", abstract 用 标题 + 域名 + 评论数 构造,
 * 解读时基于这些信息生成 (不下载 PDF).
 */
import { CapacitorHttp, HttpResponse } from '@capacitor/core';
import type { Paper } from '@/lib/types';

const HN_API = 'https://hacker-news.firebaseio.com/v0';

interface HnItem {
  id: number;
  title?: string;
  url?: string;
  by?: string;
  score?: number;
  descendants?: number;
  time?: number;
  type?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// HN 是 Firebase API, 限流宽松, 但批量抓 item 时还是留点间隔
const REQ_INTERVAL_MS = 250;
let _lastCall = 0;
async function throttleHn() {
  const now = Date.now();
  const elapsed = now - _lastCall;
  if (elapsed < REQ_INTERVAL_MS) {
    await sleep(REQ_INTERVAL_MS - elapsed);
  }
  _lastCall = Date.now();
}

async function hnGet<T>(url: string): Promise<T> {
  await throttleHn();
  const res: HttpResponse = await CapacitorHttp.get({
    url,
    headers: { 'User-Agent': 'zhidu/0.1' },
    responseType: 'json',
    connectTimeout: 15000,
    readTimeout: 60000,
  });
  if (res.status >= 400) {
    throw new Error(`HN API 错误 ${res.status}`);
  }
  return res.data as T;
}

/** 域名提取 (从故事 url) */
function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function itemToMeta(item: HnItem): Paper {
  const title = item.title || `HN 热帖 #${item.id}`;
  const domain = domainOf(item.url || '');
  const abstract = [
    title,
    domain ? `链接: ${domain}` : '',
    item.by ? `发布者: ${item.by}` : '',
    `HN 评分: ${item.score ?? 0} 分, ${item.descendants ?? 0} 条评论`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    arxiv_id: `hn-${item.id}`,
    source: 'hackernews',
    title,
    authors: item.by ? [item.by] : [],
    abstract,
    categories: ['HN'],
    published: item.time
      ? new Date(item.time * 1000).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    // 无 PDF: 解读基于摘要; 详情页"原文"按钮用 url
    pdf_url: item.url || `https://news.ycombinator.com/item?id=${item.id}`,
    interpretation: null,
    status: 'pending',
  };
}

/**
 * 拉取当前 Top 故事 metadata 入库用.
 * @param maxResults 最多返回多少个故事
 * @param existingIds 已入库的 HN story ID; 跳过后继续向下找，避免热门榜未变化时一直拉到 0 篇
 */
export async function fetchHnTop(
  maxResults = 10,
  existingIds: ReadonlySet<string> = new Set()
): Promise<Paper[]> {
  console.log('[hn] 拉取 Hacker News Top 故事...');
  const ids = await hnGet<number[]>(`${HN_API}/topstories.json`);
  const out: Paper[] = [];
  for (const id of ids) {
    if (existingIds.has(`hn-${id}`)) {
      continue;
    }
    try {
      const item = await hnGet<HnItem>(`${HN_API}/item/${id}.json`);
      // 只要故事 (不要 job/poll), 且带标题
      if (item && item.type === 'story' && item.title) {
        out.push(itemToMeta(item));
      }
      if (out.length >= maxResults) break;
    } catch (e) {
      console.warn(`[hn] 抓取 story ${id} 失败:`, e);
    }
  }
  console.log(`[hn] 拉到 ${out.length} 个故事`);
  return out;
}

export { domainOf };
