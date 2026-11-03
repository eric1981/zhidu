"""SQLite 存储层

表设计:
- papers: 论文元数据 + 解读内容
- 解读生成状态字段: pending / done / failed
"""
import os
import sqlite3
from contextlib import contextmanager
from typing import Optional

from app.config import DB_PATH


SCHEMA = """
CREATE TABLE IF NOT EXISTS papers (
    arxiv_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    authors TEXT NOT NULL,
    abstract TEXT NOT NULL,
    categories TEXT NOT NULL,
    published TEXT NOT NULL,
    pdf_url TEXT NOT NULL,
    interpretation TEXT,
    status TEXT DEFAULT 'pending',   -- pending / processing / done / failed
    error TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_papers_status ON papers(status);
CREATE INDEX IF NOT EXISTS idx_papers_published ON papers(published);
"""


@contextmanager
def get_conn():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(SCHEMA)


def upsert_paper(paper: dict) -> None:
    """插入或更新论文元数据 (不含解读)"""
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO papers (arxiv_id, title, authors, abstract, categories, published, pdf_url, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
            ON CONFLICT(arxiv_id) DO UPDATE SET
                title=excluded.title,
                authors=excluded.authors,
                abstract=excluded.abstract,
                categories=excluded.categories,
                published=excluded.published,
                pdf_url=excluded.pdf_url,
                updated_at=datetime('now')
            """,
            (
                paper["arxiv_id"],
                paper["title"],
                "|".join(paper["authors"]),
                paper["abstract"],
                ",".join(paper["categories"]),
                paper["published"],
                paper["pdf_url"],
            ),
        )


def set_interpretation(arxiv_id: str, interpretation: str) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE papers SET interpretation=?, status='done', error=NULL,
                updated_at=datetime('now')
            WHERE arxiv_id=?
            """,
            (interpretation, arxiv_id),
        )


def set_status(arxiv_id: str, status: str, error: Optional[str] = None) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE papers SET status=?, error=?, updated_at=datetime('now')
            WHERE arxiv_id=?
            """,
            (status, error, arxiv_id),
        )


def get_paper(arxiv_id: str) -> Optional[dict]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM papers WHERE arxiv_id=?", (arxiv_id,)).fetchone()
        return _row_to_dict(row)


def list_papers(
    status: Optional[str] = "done",
    limit: int = 20,
    offset: int = 0,
    random: bool = False,
    exclude: Optional[list] = None,
) -> list:
    """获取论文列表, 默认只返回解读完成的

    - random=True 时按 RANDOM() 排序 (用于"换一批"推荐)
    - exclude=[id1, id2, ...] 排除指定 arxiv_id (避免重复推送)
    """
    conditions = []
    params = []
    if status:
        conditions.append("status = ?")
        params.append(status)
    if exclude:
        placeholders = ",".join("?" * len(exclude))
        conditions.append(f"arxiv_id NOT IN ({placeholders})")
        params.extend(exclude)

    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    order = "ORDER BY RANDOM()" if random else "ORDER BY published DESC"
    sql = f"SELECT * FROM papers {where} {order} LIMIT ? OFFSET ?"
    params.extend([limit, offset])

    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
        return [_row_to_dict(r) for r in rows]


def count_papers(status: Optional[str] = "done") -> int:
    return count_papers_excluding(status=status)


def count_papers_excluding(
    status: Optional[str] = "done", exclude: Optional[list] = None
) -> int:
    with get_conn() as conn:
        conditions = []
        params = []
        if status:
            conditions.append("status = ?")
            params.append(status)
        if exclude:
            placeholders = ",".join("?" * len(exclude))
            conditions.append(f"arxiv_id NOT IN ({placeholders})")
            params.extend(exclude)
        where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        row = conn.execute(f"SELECT COUNT(*) c FROM papers {where}", params).fetchone()
        return row["c"] if row else 0


def list_pending(limit: int = 10) -> list:
    """获取待解读的论文"""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM papers WHERE status='pending' LIMIT ?", (limit,)
        ).fetchall()
        return [_row_to_dict(r) for r in rows]


def _row_to_dict(row) -> Optional[dict]:
    if not row:
        return None
    d = dict(row)
    d["authors"] = d["authors"].split("|") if d["authors"] else []
    d["categories"] = d["categories"].split(",") if d["categories"] else []
    return d
