"""FastAPI 应用入口"""
import threading
import time
from datetime import datetime

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import SCHEDULE_ENABLED, SCHEDULE_INTERVAL_HOURS, ARXIV_BATCH_SIZE
from app.db import init_db, count_papers
from app.api import papers

# print 即时输出, 方便看调度日志
def _log(msg: str):
    print(msg, flush=True)


app = FastAPI(title="纸读 - arxiv 人话翻译", version="0.1.0")

# 允许前端跨域 (P1 开发期)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(papers.router, prefix="/api")


def _scheduler_loop():
    """后台线程: 每 SCHEDULE_INTERVAL_HOURS 小时跑一次 fetch + interpret

    用线程 + sleep 而非 APScheduler, 避免引入新依赖。
    服务重启后计时从头开始 (对本场景可接受: 用户只要"每6小时一次")。
    """
    from scripts.ingest import cmd_auto

    interval = SCHEDULE_INTERVAL_HOURS * 3600
    while True:
        try:
            _log(f"[scheduler] {datetime.now()} 触发定时任务")
            cmd_auto()
        except Exception as e:
            _log(f"[scheduler] 失败: {e}")
        time.sleep(interval)


@app.on_event("startup")
def _startup():
    init_db()
    _log(f"[startup] DB 初始化完成, 已解读论文: {count_papers('done')} 篇")
    if SCHEDULE_ENABLED:
        t = threading.Thread(target=_scheduler_loop, daemon=True)
        t.start()
        _log(
            f"[startup] 已启动定时调度: 每 {SCHEDULE_INTERVAL_HOURS} 小时抓取 "
            f"{ARXIV_BATCH_SIZE} 篇并解读"
        )
    else:
        _log("[startup] 定时调度已禁用 (SCHEDULE_ENABLED=false)")


@app.get("/")
def root():
    return {"name": "纸读", "docs": "/docs", "api": "/api"}
