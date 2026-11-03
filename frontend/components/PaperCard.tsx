"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import type { Paper } from "@/lib/types";
import { parseInterpretation, formatDate, formatCategories } from "@/lib/parse";

interface Props {
  paper: Paper;
  index: number;
}

// 用 arxiv_id 生成稳定的色彩变体
function gradientFor(id: string): string {
  const variants = [
    "paper-gradient",
    "paper-gradient-2",
    "paper-gradient-3",
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return variants[Math.abs(hash) % variants.length];
}

export default function PaperCard({ paper, index }: Props) {
  const parsed = parseInterpretation(paper.interpretation || "");
  const gradient = gradientFor(paper.arxiv_id);
  const catText = formatCategories(paper.categories);
  // 来源徽标
  const sourceLabel =
    paper.source === "hackernews"
      ? "HN"
      : paper.source === "github"
      ? "GH"
      : "arXiv";

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.5,
        delay: Math.min(index * 0.06, 0.4),
        ease: [0.22, 1, 0.36, 1],
      }}
    >
      <Link href={`/paper?id=${paper.arxiv_id}`} className="block group">
        <article className="relative overflow-hidden rounded-2xl bg-card border border-line hover:border-ink/20 transition-all duration-300 hover:shadow-[0_12px_40px_-12px_rgba(26,24,21,0.18)] hover:-translate-y-0.5">
          {/* 顶部装饰条 */}
          <div className={`h-28 ${gradient} relative grain overflow-hidden`}>
            <div className="absolute inset-0 flex items-end p-4 gap-1.5">
              <span className="text-[10px] font-mono uppercase tracking-widest text-ink-2/70 bg-card/40 backdrop-blur-sm px-2 py-0.5 rounded-full">
                {paper.arxiv_id}
              </span>
              <span className="text-[10px] font-mono uppercase tracking-widest text-ink-2/70 bg-spark/10 border border-spark/20 px-2 py-0.5 rounded-full">
                {sourceLabel}
              </span>
            </div>
            {/* 装饰性几何 */}
            <svg
              className="absolute -right-6 -top-6 opacity-30"
              width="120"
              height="120"
              viewBox="0 0 120 120"
              fill="none"
            >
              <circle cx="60" cy="60" r="40" stroke="#1a1815" strokeWidth="0.5" />
              <circle cx="60" cy="60" r="28" stroke="#1a1815" strokeWidth="0.5" />
              <circle cx="60" cy="60" r="16" stroke="#1a1815" strokeWidth="0.5" />
            </svg>
          </div>

          <div className="p-5 space-y-3">
            {/* 钩子 - 大字标题 */}
            {parsed.hook && (
              <h2 className="font-serif text-[19px] leading-[1.4] font-medium text-ink line-clamp-3">
                {parsed.hook}
              </h2>
            )}

            {/* 副标题: 【解读】+ 论文原标题 */}
            <p className="text-[11px] leading-snug text-ink-3 line-clamp-1">
              <span className="text-spark font-medium">【解读】</span>
              <span className="text-ink-2">{paper.title}</span>
            </p>

            {/* 论文在讲啥 - 简短摘要 */}
            {parsed.summary && (
              <p className="text-[13px] leading-relaxed text-ink-2 line-clamp-2">
                {parsed.summary}
              </p>
            )}

            {/* 元信息 */}
            <div className="flex items-center gap-2 text-[11px] text-ink-3 pt-1">
              {catText && (
                <span className="px-2 py-0.5 rounded-full bg-paper-2 text-ink-2 font-medium">
                  {catText}
                </span>
              )}
              <span>·</span>
              <span>{formatDate(paper.published)}</span>
            </div>

            {/* 标签预览: 灵感/商业 */}
            {(parsed.sparks.length > 0 || parsed.business.whoMakes) && (
              <div className="flex items-center gap-2 pt-1">
                {parsed.sparks.length > 0 && (
                  <span className="text-[10px] font-medium text-spark bg-spark-soft px-2 py-1 rounded-full">
                    💡 {parsed.sparks.length} 条灵感
                  </span>
                )}
                {parsed.business.whoMakes && (
                  <span className="text-[10px] font-medium text-mint bg-mint-soft px-2 py-1 rounded-full">
                    💰 商业洞察
                  </span>
                )}
              </div>
            )}
          </div>

          {/* hover 提示 */}
          <div className="absolute top-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity">
            <span className="text-[11px] text-ink-3 font-medium">阅读 →</span>
          </div>
        </article>
      </Link>
    </motion.div>
  );
}
