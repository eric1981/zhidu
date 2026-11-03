/**
 * SQLite 存储层
 *
 * 移植自 Python 端 backend/app/db.py
 * 用 @capacitor-community/sqlite 在 Android 本地持久化论文数据.
 * 表结构与 Python 版完全一致.
 */
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import type { Paper, PaperStatus } from '@/lib/types';

const DB_NAME = 'reader';
const DB_ENCRYPTION = 'no-encryption';
const DB_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS papers (
    arxiv_id TEXT PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'arxiv',
    title TEXT NOT NULL,
    authors TEXT NOT NULL,
    abstract TEXT NOT NULL,
    categories TEXT NOT NULL,
    published TEXT NOT NULL,
    pdf_url TEXT NOT NULL,
    interpretation TEXT,
    status TEXT DEFAULT 'pending',
    error TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_papers_status ON papers(status);
CREATE INDEX IF NOT EXISTS idx_papers_published ON papers(published);

-- 收藏表
CREATE TABLE IF NOT EXISTS favorites (
    arxiv_id TEXT PRIMARY KEY,
    created_at TEXT DEFAULT (datetime('now'))
);

-- 阅读进度表 (Step 3 用)
CREATE TABLE IF NOT EXISTS reading_progress (
    arxiv_id TEXT PRIMARY KEY,
    scroll_pct REAL DEFAULT 0,
    read_seconds INTEGER DEFAULT 0,
    last_read_at TEXT DEFAULT (datetime('now')),
    finished INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_progress_last_read ON reading_progress(last_read_at);

-- 用户行为事件: 只记录对推荐有价值的离散行为, 不记录正文内容
CREATE TABLE IF NOT EXISTS user_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    arxiv_id TEXT,
    source TEXT,
    categories TEXT,
    value REAL,
    text_value TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_user_events_created ON user_events(created_at);
CREATE INDEX IF NOT EXISTS idx_user_events_type ON user_events(event_type);

-- 由事件压缩出来的本地偏好画像
CREATE TABLE IF NOT EXISTS taste_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    profile_json TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
);
`;

let sqlite: SQLiteConnection | null = null;
let db: SQLiteDBConnection | null = null;
let initPromise: Promise<SQLiteDBConnection> | null = null;

async function platformSupportsSqlite(): Promise<boolean> {
  try {
    // platform 不在 @capacitor/core 的命名导出里, 通过 Capacitor 实例的 getPlatform 取
    const { Capacitor } = await import('@capacitor/core');
    const p = Capacitor.getPlatform();
    // web 上 capacitor-community/sqlite 需要 sql-adapter + wa-sqlite, 这里默认不支持
    return p === 'android' || p === 'ios';
  } catch {
    return false;
  }
}

/**
 * 初始化数据库 (创建连接 + 建表).
 * 幂等, 多次调用安全.
 */
export async function initDb(): Promise<SQLiteDBConnection> {
  if (db) return db;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!sqlite) {
      sqlite = new SQLiteConnection(CapacitorSQLite);
    }
    const ok = await platformSupportsSqlite();
    if (!ok) {
      // web / SSR 环境: 跳过真实建表, 让上层去用 fallback
      throw new Error(
        '当前平台不支持本地 SQLite (请在 Android 设备或模拟器中运行)'
      );
    }
    const conn = await sqlite.createConnection(
      DB_NAME,
      false,
      DB_ENCRYPTION,
      DB_VERSION,
      false
    );
    await conn.open();
    await conn.execute(SCHEMA);
    // 迁移: 旧库没有 source 列, 补上 (默认 'arxiv').
    // 注意: source 索引不能放 SCHEMA 里 — 旧表无 source 列时 CREATE INDEX 会直接报错,
    // 必须在这里先补列, 再建索引.
    try {
      const cols = await conn.query(`PRAGMA table_info(papers)`);
      const hasSource = (cols.values || []).some(
        (c) => (c as { name?: string }).name === 'source'
      );
      if (!hasSource) {
        await conn.run(
          `ALTER TABLE papers ADD COLUMN source TEXT NOT NULL DEFAULT 'arxiv'`
        );
      }
      await conn.execute(
        `CREATE INDEX IF NOT EXISTS idx_papers_source ON papers(source)`
      );
    } catch (e) {
      console.warn('[db] source 列迁移失败:', e);
    }
    // 数据修复: 旧版本 bug 导致短论文 pct=0 时 finished 一直是 0, 
    // 把 scroll_pct >= 0.9 但 finished=0 的记录修正为 finished=1
    try {
      await conn.run(
        `UPDATE reading_progress SET finished = 1 WHERE scroll_pct >= 0.9 AND finished = 0`
      );
    } catch (e) {
      // 修复失败不影响启动
      console.warn("[db] 修复 reading_progress.finished 失败:", e);
    }
    db = conn;
    return conn;
  })();

  return initPromise;
}

/* --------------------------- 行转对象 --------------------------- */

interface PaperRow {
  arxiv_id: string;
  source?: string;
  title: string;
  authors: string;
  abstract: string;
  categories: string;
  published: string;
  pdf_url: string;
  interpretation: string | null;
  status: string;
  error: string | null;
  created_at?: string;
  updated_at?: string;
}

function rowToPaper(row: PaperRow | null | undefined): Paper | null {
  if (!row) return null;
  return {
    arxiv_id: row.arxiv_id,
    source: (row.source as Paper['source']) || 'arxiv',
    title: row.title,
    authors: row.authors ? row.authors.split('|') : [],
    abstract: row.abstract,
    categories: row.categories ? row.categories.split(',') : [],
    published: row.published,
    pdf_url: row.pdf_url,
    interpretation: row.interpretation,
    status: (row.status as PaperStatus) || 'pending',
    error: row.error ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/* --------------------------- CRUD --------------------------- */

/** 插入或更新论文元数据 (不含解读) */
export async function upsertPaper(paper: Paper): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `INSERT INTO papers (arxiv_id, source, title, authors, abstract, categories, published, pdf_url, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
     ON CONFLICT(arxiv_id) DO UPDATE SET
        source=excluded.source,
        title=excluded.title,
        authors=excluded.authors,
        abstract=excluded.abstract,
        categories=excluded.categories,
        published=excluded.published,
        pdf_url=excluded.pdf_url,
        updated_at=datetime('now')`,
    [
      paper.arxiv_id,
      paper.source || 'arxiv',
      paper.title,
      (paper.authors || []).join('|'),
      paper.abstract,
      (paper.categories || []).join(','),
      paper.published,
      paper.pdf_url,
    ]
  );
}

/** 保存解读, 状态置 done */
export async function setInterpretation(
  arxivId: string,
  interpretation: string
): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `UPDATE papers SET interpretation=?, status='done', error=NULL, updated_at=datetime('now')
     WHERE arxiv_id=?`,
    [interpretation, arxivId]
  );
}

/** 更新状态 (含可选错误信息) */
export async function setStatus(
  arxivId: string,
  status: PaperStatus,
  error: string | null = null
): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `UPDATE papers SET status=?, error=?, updated_at=datetime('now')
     WHERE arxiv_id=?`,
    [status, error, arxivId]
  );
}

/** 获取单篇 */
export async function getPaper(arxivId: string): Promise<Paper | null> {
  const conn = await initDb();
  const res = await conn.query(
    'SELECT * FROM papers WHERE arxiv_id=?',
    [arxivId]
  );
  return rowToPaper((res.values?.[0] as PaperRow) ?? null);
}

export interface ListOptions {
  status?: PaperStatus | null;
  limit?: number;
  offset?: number;
  random?: boolean;
  exclude?: string[];
  search?: string;        // 在 title/abstract/interpretation 里模糊搜索
  category?: string;     // 按类别过滤 (categories LIKE)
  onlyFavorites?: boolean; // 只看收藏
}

/** 列表查询, 默认只返回解读完成的 */
export async function listPapers(
  opts: ListOptions = {}
): Promise<Paper[]> {
  const {
    status = 'done',
    limit = 20,
    offset = 0,
    random = false,
    exclude = [],
    search,
    category,
    onlyFavorites,
  } = opts;

  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (status) {
    conditions.push('p.status = ?');
    params.push(status);
  }
  if (exclude.length > 0) {
    const placeholders = exclude.map(() => '?').join(',');
    conditions.push(`p.arxiv_id NOT IN (${placeholders})`);
    params.push(...exclude);
  }
  if (search && search.trim()) {
    const kw = `%${search.trim()}%`;
    conditions.push('(p.title LIKE ? OR p.abstract LIKE ? OR p.interpretation LIKE ?)');
    params.push(kw, kw, kw);
  }
  if (category && category.trim()) {
    conditions.push('p.categories LIKE ?');
    params.push(`%${category.trim()}%`);
  }
  if (onlyFavorites) {
    conditions.push('EXISTS (SELECT 1 FROM favorites f WHERE f.arxiv_id = p.arxiv_id)');
  }

  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const order = random ? 'ORDER BY RANDOM()' : 'ORDER BY p.published DESC';
  const sql = `SELECT p.* FROM papers p ${where} ${order} LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const conn = await initDb();
  const res = await conn.query(sql, params as unknown as string[]);
  const rows = (res.values || []) as PaperRow[];
  return rows.map((r) => rowToPaper(r) as Paper);
}

/** 计数 */
export async function countPapers(
  status: PaperStatus | null = 'done'
): Promise<number> {
  const conn = await initDb();
  const res =
    status === null
      ? await conn.query('SELECT COUNT(*) AS c FROM papers')
      : await conn.query('SELECT COUNT(*) AS c FROM papers WHERE status=?', [
          status,
        ]);
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/**
 * 带过滤条件的计数 (与 listPapers 的 WHERE 条件一致).
 * 用于搜索 / 收藏夹等场景的精确总数, 修复"搜索时总数只算当前页"的问题.
 */
export async function countFiltered(opts: ListOptions = {}): Promise<number> {
  const { status = 'done', search, category, onlyFavorites } = opts;
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (status) {
    conditions.push('p.status = ?');
    params.push(status);
  }
  if (search && search.trim()) {
    const kw = `%${search.trim()}%`;
    conditions.push('(p.title LIKE ? OR p.abstract LIKE ? OR p.interpretation LIKE ?)');
    params.push(kw, kw, kw);
  }
  if (category && category.trim()) {
    conditions.push('p.categories LIKE ?');
    params.push(`%${category.trim()}%`);
  }
  if (onlyFavorites) {
    conditions.push('EXISTS (SELECT 1 FROM favorites f WHERE f.arxiv_id = p.arxiv_id)');
  }
  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const conn = await initDb();
  const res = await conn.query(`SELECT COUNT(*) AS c FROM papers p ${where}`, params as unknown as string[]);
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/** 获取待解读的论文 (包含 failed 状态, 支持重试) */
export async function listPending(limit = 10): Promise<Paper[]> {
  const conn = await initDb();
  const res = await conn.query(
    "SELECT * FROM papers WHERE status IN ('pending', 'failed') ORDER BY updated_at ASC LIMIT ?",
    [String(limit)]
  );
  const rows = (res.values || []) as PaperRow[];
  return rows.map((r) => rowToPaper(r) as Paper);
}

/* --------------------------- 收藏 --------------------------- */

/** 添加收藏 */
export async function addFavorite(arxivId: string): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `INSERT OR IGNORE INTO favorites (arxiv_id) VALUES (?)`,
    [arxivId]
  );
}

/** 取消收藏 */
export async function removeFavorite(arxivId: string): Promise<void> {
  const conn = await initDb();
  await conn.run(`DELETE FROM favorites WHERE arxiv_id=?`, [arxivId]);
}

/** 是否已收藏 */
export async function isFavorite(arxivId: string): Promise<boolean> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT 1 FROM favorites WHERE arxiv_id=? LIMIT 1`,
    [arxivId]
  );
  return (res.values?.length ?? 0) > 0;
}

/** 获取所有收藏的 arxiv_id (集合) */
export async function listFavoriteIds(): Promise<Set<string>> {
  const conn = await initDb();
  const res = await conn.query(`SELECT arxiv_id FROM favorites`);
  const ids = (res.values || []) as { arxiv_id: string }[];
  return new Set(ids.map((r) => r.arxiv_id));
}

/** 获取收藏数量 */
export async function countFavorites(): Promise<number> {
  const conn = await initDb();
  const res = await conn.query(`SELECT COUNT(*) AS c FROM favorites`);
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/* --------------------------- 阅读进度 --------------------------- */

export interface ReadingProgress {
  arxiv_id: string;
  scroll_pct: number;
  read_seconds: number;
  last_read_at: string;
  finished: boolean;
}

/** 更新阅读进度 (upsert, read_seconds 为累计值, 直接覆盖) */
export async function updateReadingProgress(
  arxivId: string,
  scrollPct: number,
  readSeconds: number,
  finished: boolean = false
): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `INSERT INTO reading_progress (arxiv_id, scroll_pct, read_seconds, last_read_at, finished)
     VALUES (?, ?, ?, datetime('now'), ?)
     ON CONFLICT(arxiv_id) DO UPDATE SET
        scroll_pct=excluded.scroll_pct,
        read_seconds=excluded.read_seconds,
        last_read_at=datetime('now'),
        finished=excluded.finished`,
    [arxivId, scrollPct, readSeconds, finished ? 1 : 0]
  );
}

export type UserEventType =
  | 'paper_open'
  | 'paper_finish'
  | 'favorite_add'
  | 'favorite_remove'
  | 'paper_share'
  | 'search'
  | 'reinterpret';

export interface UserEvent {
  id?: number;
  event_type: UserEventType;
  arxiv_id?: string;
  source?: string;
  categories?: string[];
  value?: number;
  text_value?: string;
  created_at?: string;
}

export interface TasteProfile {
  version: 1;
  totalEvents: number;
  categoryWeights: Record<string, number>;
  sourceWeights: Record<string, number>;
  styleWeights: Record<string, number>;
  preferredReadSeconds: number;
  preferredCompletionRate: number;
  preferredSearchTerms: string[];
  updatedAt: string;
}

const EMPTY_TASTE_PROFILE: TasteProfile = {
  version: 1,
  totalEvents: 0,
  categoryWeights: {},
  sourceWeights: {},
  styleWeights: {},
  preferredReadSeconds: 0,
  preferredCompletionRate: 0,
  preferredSearchTerms: [],
  updatedAt: '',
};

/** 记录离散用户行为, 供本地画像学习使用. */
export async function recordUserEvent(event: UserEvent): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `INSERT INTO user_events
      (event_type, arxiv_id, source, categories, value, text_value)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      event.event_type,
      event.arxiv_id ?? null,
      event.source ?? null,
      (event.categories || []).join(',') || null,
      event.value ?? null,
      event.text_value ?? null,
    ]
  );
}

/** 读取最近行为. 画像更新在 agent/profile 层完成, 这里保持 DB 层无业务逻辑. */
export async function listUserEvents(limit = 300): Promise<UserEvent[]> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT id, event_type, arxiv_id, source, categories, value, text_value, created_at
     FROM user_events
     ORDER BY id DESC
     LIMIT ?`,
    [String(limit)]
  );
  const rows = (res.values || []) as Array<{
    id?: number;
    event_type: UserEventType;
    arxiv_id?: string | null;
    source?: string | null;
    categories?: string | null;
    value?: number | null;
    text_value?: string | null;
    created_at?: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    event_type: row.event_type,
    arxiv_id: row.arxiv_id ?? undefined,
    source: row.source ?? undefined,
    categories: row.categories
      ? row.categories.split(',').map((v) => v.trim()).filter(Boolean)
      : [],
    value: row.value ?? undefined,
    text_value: row.text_value ?? undefined,
    created_at: row.created_at,
  }));
}

/** 保存压缩后的本地偏好画像. */
export async function saveTasteProfile(profile: TasteProfile): Promise<void> {
  const conn = await initDb();
  await conn.run(
    `INSERT INTO taste_profile (id, profile_json, updated_at)
     VALUES (1, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET
       profile_json=excluded.profile_json,
       updated_at=datetime('now')`,
    [JSON.stringify(profile)]
  );
}

/** 获取本地偏好画像, 损坏时回退为空画像. */
export async function getTasteProfile(): Promise<TasteProfile> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT profile_json, updated_at FROM taste_profile WHERE id=1 LIMIT 1`
  );
  const row = (res.values?.[0] as {
    profile_json?: string;
    updated_at?: string;
  }) ?? null;
  if (!row?.profile_json) return { ...EMPTY_TASTE_PROFILE };
  try {
    const parsed = JSON.parse(row.profile_json) as Partial<TasteProfile>;
    return {
      ...EMPTY_TASTE_PROFILE,
      ...parsed,
      updatedAt: parsed.updatedAt || row.updated_at || '',
    };
  } catch {
    return { ...EMPTY_TASTE_PROFILE };
  }
}

/** 获取单篇阅读进度 */
export async function getReadingProgress(
  arxivId: string
): Promise<ReadingProgress | null> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT * FROM reading_progress WHERE arxiv_id=?`,
    [arxivId]
  );
  const row = (res.values?.[0] as Partial<ReadingProgress> & { finished?: number }) ?? null;
  if (!row) return null;
  return {
    arxiv_id: row.arxiv_id!,
    scroll_pct: Number(row.scroll_pct ?? 0),
    read_seconds: Number(row.read_seconds ?? 0),
    last_read_at: row.last_read_at ?? '',
    finished: Boolean(row.finished),
  };
}

/** 带标题的阅读进度 (继续阅读入口用) */
export interface ReadingProgressWithTitle extends ReadingProgress {
  title: string;
}

/** 获取最近阅读的 N 篇 (继续阅读入口用), JOIN papers 取 title */
export async function listRecentProgress(
  limit = 5
): Promise<ReadingProgressWithTitle[]> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT rp.*, p.title as title
     FROM reading_progress rp
     LEFT JOIN papers p ON rp.arxiv_id = p.arxiv_id
     WHERE rp.finished = 0
     ORDER BY rp.last_read_at DESC
     LIMIT ?`,
    [String(limit)]
  );
  const rows = (res.values || []) as (Partial<ReadingProgress> & { finished?: number; title?: string })[];
  return rows.map((row) => ({
    arxiv_id: row.arxiv_id!,
    title: row.title ?? '',
    scroll_pct: Number(row.scroll_pct ?? 0),
    read_seconds: Number(row.read_seconds ?? 0),
    last_read_at: row.last_read_at ?? '',
    finished: Boolean(row.finished),
  }));
}

/** 获取未读的已解读论文 (没有 reading_progress 记录), 支持随机 + 排除已展示 */
export async function listUnread(
  limit = 10,
  random = false,
  exclude: string[] = []
): Promise<Paper[]> {
  const conn = await initDb();
  const order = random ? 'ORDER BY RANDOM()' : 'ORDER BY p.published DESC';
  let where = `rp.arxiv_id IS NULL AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))`;
  const params: string[] = [];
  if (exclude.length > 0) {
    where += ` AND p.arxiv_id NOT IN (${exclude.map(() => '?').join(',')})`;
    params.push(...exclude);
  }
  const res = await conn.query(
    `SELECT p.* FROM papers p
     LEFT JOIN reading_progress rp ON p.arxiv_id = rp.arxiv_id
     WHERE ${where}
     ${order}
     LIMIT ?`,
    [...params, String(limit)]
  );
  const rows = (res.values || []) as PaperRow[];
  return rows.map((r) => rowToPaper(r) as Paper);
}

/** 未读论文总数 (与 listUnread 同条件) */
export async function countUnread(): Promise<number> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT COUNT(*) AS c FROM papers p
     LEFT JOIN reading_progress rp ON p.arxiv_id = rp.arxiv_id
     WHERE rp.arxiv_id IS NULL AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))`
  );
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/** 获取已读完的论文 */
export async function listFinished(limit = 20, offset = 0): Promise<Paper[]> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT p.* FROM papers p
     INNER JOIN reading_progress rp ON p.arxiv_id = rp.arxiv_id
     WHERE rp.finished = 1 AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))
     ORDER BY rp.last_read_at DESC
     LIMIT ? OFFSET ?`,
    [String(limit), String(offset)]
  );
  const rows = (res.values || []) as PaperRow[];
  return rows.map((r) => rowToPaper(r) as Paper);
}

/** 已读完论文总数 (与 listFinished 同条件) */
export async function countFinished(): Promise<number> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT COUNT(*) AS c FROM papers p
     INNER JOIN reading_progress rp ON p.arxiv_id = rp.arxiv_id
     WHERE rp.finished = 1 AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))`
  );
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/** 获取在读（未读完）的论文 */
export async function listReading(limit = 20, offset = 0): Promise<Paper[]> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT p.* FROM papers p
     INNER JOIN reading_progress rp ON p.arxiv_id = rp.arxiv_id
     WHERE rp.finished = 0 AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))
     ORDER BY rp.last_read_at DESC
     LIMIT ? OFFSET ?`,
    [String(limit), String(offset)]
  );
  const rows = (res.values || []) as PaperRow[];
  return rows.map((r) => rowToPaper(r) as Paper);
}

/** 在读论文总数 (与 listReading 同条件) */
export async function countReading(): Promise<number> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT COUNT(*) AS c FROM papers p
     INNER JOIN reading_progress rp ON p.arxiv_id = rp.arxiv_id
     WHERE rp.finished = 0 AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))`
  );
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/* --------------------------- 今日速览 (每日简报) --------------------------- */

/** 今日 (本地时区) 入库的已解读论文. created_at 存的是 UTC, 用 localtime 对齐本地日期. */
export async function listTodayPapers(limit = 20): Promise<Paper[]> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT p.* FROM papers p
     WHERE date(p.created_at, 'localtime') = date('now', 'localtime')
       AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))
     ORDER BY p.created_at DESC
     LIMIT ?`,
    [String(limit)]
  );
  const rows = (res.values || []) as PaperRow[];
  return rows.map((r) => rowToPaper(r) as Paper);
}

/** 今日新增的已解读论文数 */
export async function countToday(): Promise<number> {
  const conn = await initDb();
  const res = await conn.query(
    `SELECT COUNT(*) AS c FROM papers p
     WHERE date(p.created_at, 'localtime') = date('now', 'localtime')
       AND (p.status = 'done' OR (p.status = 'failed' AND p.interpretation IS NOT NULL AND p.interpretation != ''))`
  );
  const row = (res.values?.[0] as { c?: number }) ?? {};
  return Number(row.c ?? 0);
}

/* --------------------------- 备份: 导出 / 导入 --------------------------- */

export interface BackupData {
  version: number;
  exportedAt: string;
  papers: Paper[];
  favorites: string[];
  readingProgress: ReadingProgress[];
}

/** 导出全部本地数据 (论文 + 收藏 + 阅读进度) 为可序列化对象 */
export async function exportAllData(): Promise<BackupData> {
  const conn = await initDb();
  const papersRes = await conn.query(`SELECT * FROM papers`);
  const papers = ((papersRes.values || []) as PaperRow[]).map(
    (r) => rowToPaper(r) as Paper
  );
  const favRes = await conn.query(`SELECT arxiv_id FROM favorites`);
  const favorites = ((favRes.values || []) as { arxiv_id: string }[]).map(
    (r) => r.arxiv_id
  );
  const progRes = await conn.query(`SELECT * FROM reading_progress`);
  const readingProgress = ((progRes.values || []) as (Partial<ReadingProgress> & { finished?: number })[]).map(
    (row) => ({
      arxiv_id: row.arxiv_id!,
      scroll_pct: Number(row.scroll_pct ?? 0),
      read_seconds: Number(row.read_seconds ?? 0),
      last_read_at: row.last_read_at ?? '',
      finished: Boolean(row.finished),
    })
  );
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    papers,
    favorites,
    readingProgress,
  };
}

/**
 * 导入备份数据 (合并恢复):
 * - papers: 按 arxiv_id upsert, 同名论文用备份数据覆盖 (含解读/状态)
 * - favorites: 合并 (INSERT OR IGNORE)
 * - readingProgress: 合并 (按 arxiv_id upsert)
 */
export async function importAllData(
  data: BackupData
): Promise<{ papers: number; favorites: number; progress: number }> {
  const conn = await initDb();
  let papers = 0;
  let favorites = 0;
  let progress = 0;

  for (const p of data.papers || []) {
    await conn.run(
      `INSERT INTO papers (arxiv_id, source, title, authors, abstract, categories, published, pdf_url, interpretation, status, error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(arxiv_id) DO UPDATE SET
          source=excluded.source,
          title=excluded.title,
          authors=excluded.authors,
          abstract=excluded.abstract,
          categories=excluded.categories,
          published=excluded.published,
          pdf_url=excluded.pdf_url,
          interpretation=excluded.interpretation,
          status=excluded.status,
          error=excluded.error,
          updated_at=datetime('now')`,
      [
        p.arxiv_id,
        p.source || 'arxiv',
        p.title,
        (p.authors || []).join('|'),
        p.abstract,
        (p.categories || []).join(','),
        p.published,
        p.pdf_url,
        p.interpretation ?? null,
        p.status || 'pending',
        p.error ?? null,
      ]
    );
    papers += 1;
  }

  for (const id of data.favorites || []) {
    await conn.run(`INSERT OR IGNORE INTO favorites (arxiv_id) VALUES (?)`, [id]);
    favorites += 1;
  }

  for (const rp of data.readingProgress || []) {
    await conn.run(
      `INSERT INTO reading_progress (arxiv_id, scroll_pct, read_seconds, last_read_at, finished)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(arxiv_id) DO UPDATE SET
          scroll_pct=excluded.scroll_pct,
          read_seconds=excluded.read_seconds,
          last_read_at=excluded.last_read_at,
          finished=excluded.finished`,
      [
        rp.arxiv_id,
        rp.scroll_pct ?? 0,
        rp.read_seconds ?? 0,
        rp.last_read_at || new Date().toISOString().slice(0, 19).replace('T', ' '),
        rp.finished ? 1 : 0,
      ]
    );
    progress += 1;
  }

  return { papers, favorites, progress };
}
