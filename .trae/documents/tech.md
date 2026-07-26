# 技术架构 - P1 MVP

## 整体架构
```
┌─────────────────────────────────┐
│ 前端 Next.js 14 (App Router)     │
│ - Tailwind CSS                  │
│ - shadcn/ui (按需组件)            │
│ - 信息流 + 详情页                │
└────────────┬────────────────────┘
             │ HTTP API
┌────────────▼────────────────────┐
│ 后端 FastAPI (已有, 端口 8000)    │
│ - /api/papers (列表/详情)        │
│ - SQLite (data/reader.db)        │
│ - DeepSeek LLM 解读生成          │
└─────────────────────────────────┘
```

## 前端技术选型
- **框架**: Next.js 14 + App Router + TypeScript
- **样式**: Tailwind CSS 4
- **字体**: Noto Serif SC (标题) + Noto Sans SC (正文)
- **动画**: Framer Motion (卡片入场 + 页面切换)
- **状态**: SWR (数据获取缓存)
- **不需要**: 全局状态管理 (P1 单页足够)

## 目录结构
```
frontend/
├── app/
│   ├── layout.tsx          # 根布局
│   ├── page.tsx            # 信息流首页
│   ├── paper/[id]/page.tsx # 详情页
│   └── globals.css
├── components/
│   ├── PaperCard.tsx       # 信息流卡片
│   ├── InterpretationView.tsx # 解读内容渲染
│   └── Header.tsx
├── lib/
│   ├── api.ts              # API client
│   └── types.ts            # TS 类型
└── package.json
```

## 数据流
1. 首页: SWR hook `/api/papers?limit=20` → 渲染 `PaperCard[]`
2. 点击卡片: 路由到 `/paper/[id]`
3. 详情页: SWR `/api/papers/[id]` → 渲染 `InterpretationView`
4. 解读内容用 markdown-like 解析 (按【钩子】【💡 灵感】等标签分段)

## API 响应格式
```typescript
interface Paper {
  arxiv_id: string;
  title: string;
  authors: string[];
  abstract: string;
  categories: string[];
  published: string;  // "2024-01-15"
  pdf_url: string;
  interpretation: string | null;  // 多段文本
  status: 'pending' | 'processing' | 'done' | 'failed';
}
```

## 解读内容结构化解析
LLM 输出按标签分段:
```
【钩子】
【论文在讲啥】
【💡 灵感】
【💰 商业洞察】
【金句】
```
前端用正则提取各段, 渲染成卡片不同样式 (钩子大字, 灵感橙色卡片, 商业洞察绿色卡片, 金句引言样式)

## CORS 已配置
后端 allow_origins=["*"], 前端 dev server 直接访问无障碍
