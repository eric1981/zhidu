"use client";

import { useState } from "react";
import PaperCard from "./PaperCard";
import type { Paper } from "@/lib/types";
import { listPapers, initDb } from "@/lib/backend/db";

const BATCH = 3;

interface Props {
  /** 首屏已显示的 arxiv_id 列表, 用于排除避免重复推荐 */
  initialIds: string[];
}

export default function LoadMore({ initialIds }: Props) {
  const [papers, setPapers] = useState<Paper[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exhausted, setExhausted] = useState(false);

  async function loadMore() {
    setLoading(true);
    setError(null);
    try {
      await initDb().catch(() => {
        /* 忽略, listPapers 内部会处理 */
      });
      const excluded = [...initialIds, ...papers.map((p) => p.arxiv_id)];
      const items = await listPapers({
        status: "done",
        limit: BATCH,
        offset: 0,
        random: true,
        exclude: excluded,
      });
      if (items.length === 0) {
        setExhausted(true);
      } else {
        setPapers((prev) => [...prev, ...items]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  // 后端论文库存量不足 (全被排除完了)
  if (exhausted) {
    return (
      <div className="text-center py-10 text-xs text-ink-3 font-mono tracking-widest">
        — 已经把全部库存读完了 · 待后续接入偏好推荐 —
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {papers.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {papers.map((paper, i) => (
            <PaperCard key={paper.arxiv_id} paper={paper} index={i} />
          ))}
        </div>
      )}

      <div className="flex justify-center py-8">
        <button
          onClick={loadMore}
          disabled={loading}
          className="px-6 py-2.5 rounded-full bg-ink text-paper text-sm font-medium hover:bg-ink-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading
            ? "加载中..."
            : error
            ? `重试 · ${error}`
            : `换一批 · 随机 ${BATCH} 篇`}
        </button>
      </div>
    </div>
  );
}
