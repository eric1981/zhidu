"""API 路由: 论文列表 + 详情 + 触发解读"""
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query
from app.db import list_papers, get_paper, count_papers_excluding, list_pending
from app.db import set_status
from app.paper_fetch import normalize_arxiv_id

router = APIRouter()


@router.get("/papers")
def api_list_papers(
    status: str = Query("done", description="pending/processing/done/failed/all"),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    random: bool = Query(False, description="随机返回, 用于'换一批'推荐"),
    exclude: str = Query("", description="逗号分隔的 arxiv_id, 这些 id 会被排除 (避免重复)"),
):
    """论文列表 (默认只返回解读完成的)"""
    s = None if status == "all" else status
    excluded = (
        [e.strip() for e in exclude.split(",") if e.strip()] if exclude else None
    )
    items = list_papers(
        status=s, limit=limit, offset=offset, random=random, exclude=excluded
    )
    total = count_papers_excluding(status=s, exclude=excluded)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/papers/{arxiv_id}")
def api_get_paper(arxiv_id: str):
    """论文详情 (含解读)"""
    aid = normalize_arxiv_id(arxiv_id)
    paper = get_paper(aid)
    if not paper:
        raise HTTPException(404, f"论文 {aid} 不存在")
    return paper


@router.post("/admin/ingest")
async def api_admin_ingest(
    arxiv_id: str = Query(..., description="arxiv id 或链接"),
    background_tasks: BackgroundTasks = None,
):
    """手动触发单篇论文的解读生成 (后台异步执行, 立即返回)
    前端可轮询 GET /papers/{arxiv_id} 看 status: processing -> done/failed"""
    from scripts.ingest import process_one
    aid = normalize_arxiv_id(arxiv_id)
    # 立即占位: 若论文已存在则置为 processing; 若不存在, process_one 内部会先 fetch 再标记
    set_status(aid, "processing")
    background_tasks.add_task(process_one, aid, True)
    return {"arxiv_id": aid, "status": "processing", "message": "已加入后台队列"}
