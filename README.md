# 纸读 (zhidu)

把硬核 arxiv 论文讲给普通人听 — 用 LLM 把论文重写成抖音式大白话, 给你灵感和商业洞察。

## 技术栈

- **后端**: FastAPI + SQLite + DeepSeek LLM + PyMuPDF
- **前端**: Next.js 16 (App Router) + Tailwind CSS v4 + Framer Motion + SWR
- **定时调度**: 后台线程, 每 6 小时自动抓取 10 篇新论文并解读

## 目录结构

```
zhidu/
├── backend/               # FastAPI 后端
│   ├── app/
│   │   ├── api/           # 路由
│   │   ├── config.py      # 配置 (从 .env 读取)
│   │   ├── db.py          # SQLite 操作
│   │   ├── llm_client.py  # DeepSeek 客户端
│   │   ├── main.py        # 入口 + 定时调度
│   │   ├── paper_fetch.py # arxiv 拉取 + PDF 解析
│   │   └── prompts.py    # LLM prompt 模板
│   ├── data/              # SQLite 数据库 (运行时生成)
│   ├── scripts/ingest.py  # 批处理: fetch / interpret / auto
│   ├── .env               # 密钥配置 (需手动创建)
│   └── requirements.txt
├── frontend/              # Next.js 前端
│   ├── app/               # 页面 (首页 + /paper/[id])
│   ├── components/        # PaperCard / InterpretationView / LoadMore
│   ├── lib/               # api / types / parse
│   └── package.json
└── .gitignore
```

## 启动

### 1. 后端

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# 配置密钥
cp .env.example .env
# 编辑 .env 填入 DEEPSEEK_API_KEY

# 启动 (定时调度随服务启动, 每 6 小时跑一次)
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 2. 前端

```bash
cd frontend
npm install

# 配置后端地址 (局域网访问需改成实际 IP)
# .env.local: NEXT_PUBLIC_API_BASE=http://<后端IP>:8000/api

npm run dev
```

打开 http://localhost:3000

## 手动触发抓取

```bash
cd backend
python -m scripts.ingest fetch       # 拉 10 篇最新论文入库
python -m scripts.ingest interpret    # 为 pending 论文生成解读
python -m scripts.ingest auto        # 一键执行 (定时任务用的就是这个)
python -m scripts.ingest run <id>    # 指定 arxiv id 拉取并解读
```

## 配置

`backend/.env` 关键项:

| 变量 | 默认 | 说明 |
|---|---|---|
| `DEEPSEEK_API_KEY` | - | DeepSeek API 密钥 (必填) |
| `DEEPSEEK_MODEL` | `deepseek-chat` | 模型名 |
| `ARXIV_BATCH_SIZE` | `10` | 每次抓取论文数 |
| `ARXIV_CATEGORIES` | `cs.AI,cs.CL,cs.LG,cs.CV,cs.RO,stat.ML` | arxiv 分类 |
| `SCHEDULE_ENABLED` | `true` | 是否启用定时调度 |
| `SCHEDULE_INTERVAL_HOURS` | `6` | 调度间隔 (小时) |
