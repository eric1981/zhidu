"""批处理: 从 arxiv 拉最新论文入库 + 为 pending 论文生成解读

用法:
    python -m scripts.ingest fetch       # 拉 ARXIV_BATCH_SIZE 篇最新论文入库
    python -m scripts.ingest interpret   # 为所有 pending 论文生成解读
    python -m scripts.ingest run [id]    # 指定 arxiv id 拉取并生成解读
    python -m scripts.ingest auto        # fetch + interpret 一键执行 (定时任务用)
"""
import sys
import os
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.config import ARXIV_BATCH_SIZE, ARXIV_CATEGORIES
from app.db import init_db, upsert_paper, set_interpretation, set_status, list_pending, get_paper
from app.paper_fetch import fetch_paper, search_latest, truncate_for_llm
from app.prompts import build_messages
from app.llm_client import generate_interpretation


def cmd_fetch():
    """拉最新论文入库 (只 metadata, 不下载 PDF)"""
    init_db()
    papers = search_latest(ARXIV_CATEGORIES, max_results=ARXIV_BATCH_SIZE)
    new_count = 0
    for p in papers:
        existing = get_paper(p["arxiv_id"])
        if existing:
            print(f"  [skip] {p['arxiv_id']} 已存在")
            continue
        upsert_paper(p)
        new_count += 1
        print(f"  [new] {p['arxiv_id']} {p['title'][:60]}")
    print(f"完成: 新增 {new_count} 篇, 共 {len(papers)} 篇")


def cmd_interpret(limit: int = 10):
    """为 pending 论文生成解读"""
    init_db()
    pending = list_pending(limit=limit)
    if not pending:
        print("没有待解读的论文")
        return

    print(f"开始解读 {len(pending)} 篇...")
    for p in pending:
        process_one(p["arxiv_id"])
        time.sleep(1)  # 礼貌延时


def cmd_run(arxiv_id: str):
    """单篇拉取并生成解读 (调试用)"""
    init_db()
    process_one(arxiv_id, force=True)


def cmd_auto():
    """一键执行: fetch + interpret (定时任务用)"""
    from app.db import count_papers
    init_db()
    before = count_papers("done")
    print(f"[auto] 开始, 当前已解读 {before} 篇")
    cmd_fetch()
    cmd_interpret(limit=10)
    after = count_papers("done")
    print(f"[auto] 完成, 已解读 {after} 篇 (新增 {after - before} 篇)")


def process_one(arxiv_id: str, force: bool = False):
    """拉取单篇论文 + 生成解读 + 写库"""
    try:
        set_status(arxiv_id, "processing")
        print(f"[{arxiv_id}] 拉取论文...")
        paper = fetch_paper(arxiv_id)
        # 更新 metadata (search_latest 不带 full_text, 这里补全)
        upsert_paper({k: v for k, v in paper.items() if k != "full_text"})
        # upsert 对新论文会置 status='pending', 这里重新标为 processing
        # 否则前端轮询会误以为还在排队
        set_status(arxiv_id, "processing")

        print(f"[{arxiv_id}] 生成解读...")
        body = truncate_for_llm(paper["full_text"], paper["abstract"])
        messages = build_messages(paper, body)
        interpretation = generate_interpretation(messages)

        set_interpretation(arxiv_id, interpretation)
        print(f"[{arxiv_id}] 完成 ✓")
        print(f"  钩子: {interpretation[:80]}...")
    except Exception as e:
        print(f"[{arxiv_id}] 失败: {e}")
        set_status(arxiv_id, "failed", error=str(e))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "help"
    if cmd == "fetch":
        cmd_fetch()
    elif cmd == "interpret":
        limit = int(sys.argv[2]) if len(sys.argv) > 2 else 10
        cmd_interpret(limit)
    elif cmd == "run":
        if len(sys.argv) < 3:
            print("用法: python -m scripts.ingest run <arxiv_id>")
            sys.exit(1)
        cmd_run(sys.argv[2])
    elif cmd == "auto":
        cmd_auto()
    else:
        print(__doc__)
