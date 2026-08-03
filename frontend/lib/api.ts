/**
 * 客户端 API 封装
 *
 * 原本通过 fetch 调 FastAPI 后端, 现在改造为直接调用本地 lib/backend/db.ts
 * 保留原 fetchPapers / fetchPaper 签名, 方便页面层不动.
 */
import type { Paper, PapersResponse } from "./types";
import {
  listPapers,
  getPaper as dbGetPaper,
  initDb,
  countPapers,
  countFavorites,
  listUnread,
  listFinished,
  listReading,
  countUnread,
  countFinished,
  countReading,
} from "@/lib/backend/db";

export interface FetchPapersOpts {
  search?: string;
  category?: string;
  onlyFavorites?: boolean;
}

/**
 * 拉取论文列表 (默认只返回解读完成的).
 * 对应原 fetchPapers.
 */
export async function fetchPapers(
  limit = 20,
  offset = 0,
  opts: FetchPapersOpts = {}
): Promise<PapersResponse> {
  try {
    await initDb();
  } catch (e) {
    // db 初始化失败 (例如 web 环境无 SQLite), 返回空集, 页面层会显示空状态
    console.warn("[api] initDb failed, returning empty:", e);
    return { items: [], total: 0, limit, offset };
  }
  const items = await listPapers({
    // 收藏时返回所有状态 (pending/processing/failed/done), 其他情况只看 done
    status: opts.onlyFavorites ? null : "done",
    limit,
    offset,
    random: false,
    search: opts.search,
    category: opts.category,
    onlyFavorites: opts.onlyFavorites,
  });
  // 有筛选时无法用 countPapers 精确计数: 收藏夹用 countFavorites, 搜索退化为当前页条数
  let total: number;
  if (opts.search) {
    total = items.length;
  } else if (opts.onlyFavorites) {
    total = await countFavorites();
  } else {
    total = await countPapers("done");
  }
  return { items, total, limit, offset };
}

/** 获取单篇论文 */
export async function fetchPaper(arxivId: string): Promise<Paper> {
  await initDb();
  const p = await dbGetPaper(arxivId);
  if (!p) {
    throw new Error(`找不到论文: ${arxivId}`);
  }
  return p;
}

/** 获取未读的已解读论文 (没有 reading_progress 记录) */
export async function fetchUnread(limit: number, random = false): Promise<Paper[]> {
  return listUnread(limit, random);
}

/** 获取已读完的论文 */
export async function fetchFinished(limit: number, offset = 0): Promise<Paper[]> {
  return listFinished(limit, offset);
}

/** 获取在读（未读完）的论文 */
export async function fetchReading(limit: number, offset = 0): Promise<Paper[]> {
  return listReading(limit, offset);
}

/** 未读论文总数 (推荐 tab 用) */
export async function fetchUnreadCount(): Promise<number> {
  await initDb().catch(() => {});
  return countUnread();
}

/** 已读完论文总数 (已读 tab 用) */
export async function fetchFinishedCount(): Promise<number> {
  await initDb().catch(() => {});
  return countFinished();
}

/** 在读论文总数 (在读 tab 用) */
export async function fetchReadingCount(): Promise<number> {
  await initDb().catch(() => {});
  return countReading();
}
