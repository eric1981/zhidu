"use client";

import { motion } from "framer-motion";
import type { Paper } from "@/lib/types";
import {
  parseInterpretation,
  formatDate,
  formatCategories,
} from "@/lib/parse";

interface Props {
  paper: Paper;
}

export default function InterpretationView({ paper }: Props) {
  const parsed = parseInterpretation(paper.interpretation || "");
  const catText = formatCategories(paper.categories);

  return (
    <div className="space-y-8">
      {/* 论文元信息条 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="flex flex-wrap items-center gap-2 text-xs text-ink-3 border-b border-line pb-4"
      >
        <span className="font-mono">{paper.arxiv_id}</span>
        <span>·</span>
        <span>{formatDate(paper.published)}</span>
        {catText && (
          <>
            <span>·</span>
            <span className="text-ink-2 font-medium">{catText}</span>
          </>
        )}
        <span>·</span>
        <span>{paper.authors.slice(0, 3).join(", ")}</span>
        {paper.authors.length > 3 && <span>等</span>}
      </motion.div>

      {/* 论文标题 */}
      <motion.h1
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.05 }}
        className="font-serif text-3xl md:text-4xl font-medium leading-[1.25] text-ink break-words"
      >
        {paper.title}
      </motion.h1>

      {/* 钩子 - 大字引言 */}
      {parsed.hook && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.15 }}
          className="relative"
        >
          <div className="absolute -left-3 top-1 bottom-1 w-[3px] bg-spark rounded-full" />
          <p className="font-serif text-2xl md:text-3xl leading-[1.4] font-medium text-ink pl-4 italic">
            {parsed.hook}
          </p>
        </motion.section>
      )}

      {/* 论文在讲啥 */}
      {parsed.summary && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.25 }}
          className="space-y-3"
        >
          <SectionLabel>论文在讲啥</SectionLabel>
          <p className="text-[16px] md:text-[17px] leading-[1.8] text-ink-2">
            {parsed.summary}
          </p>
        </motion.section>
      )}

      {/* 👤 作者背景 */}
      {parsed.authorBackground && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.28 }}
          className="space-y-3"
        >
          <SectionLabel>👤 作者背景</SectionLabel>
          <p className="text-[15px] leading-[1.75] text-ink-2 bg-paper-2/50 border border-line rounded-lg px-4 py-3">
            {parsed.authorBackground}
          </p>
        </motion.section>
      )}

      {/* 🔑 关键概念 */}
      {parsed.keyConcepts.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.3 }}
          className="space-y-4"
        >
          <SectionLabel accent="spark">🔑 关键概念</SectionLabel>
          <div className="grid gap-2.5">
            {parsed.keyConcepts.map((c, i) => (
              <div
                key={i}
                className="flex flex-col md:flex-row md:items-baseline gap-1 md:gap-3 bg-paper border border-line rounded-lg px-4 py-3"
              >
                <span className="font-mono text-[13px] text-spark font-medium md:min-w-[140px]">
                  {c.name}
                </span>
                <span className="text-[14px] leading-[1.7] text-ink-2">
                  {c.explanation}
                </span>
              </div>
            ))}
          </div>
        </motion.section>
      )}

      {/* 💡 灵感 */}
      {parsed.sparks.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.35 }}
          className="space-y-4"
        >
          <SectionLabel accent="spark">💡 灵感</SectionLabel>
          <div className="space-y-3">
            {parsed.sparks.map((s, i) => (
              <div
                key={i}
                className="relative bg-spark-soft border border-spark/15 rounded-xl p-5 pl-14"
              >
                <span className="absolute left-5 top-5 font-serif text-2xl font-bold text-spark/40">
                  {i + 1}
                </span>
                <p className="text-[15px] leading-[1.75] text-ink">{s}</p>
              </div>
            ))}
          </div>
        </motion.section>
      )}

      {/* 💰 商业洞察 */}
      {(parsed.business.whoMakes ||
        parsed.business.whoLoses ||
        parsed.business.timing) && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.45 }}
          className="space-y-4"
        >
          <SectionLabel accent="mint">💰 商业洞察</SectionLabel>
          <div className="grid gap-3">
            {parsed.business.whoMakes && (
              <BusinessCard
                label="谁能赚钱"
                content={parsed.business.whoMakes}
                accent="mint"
              />
            )}
            {parsed.business.whoLoses && (
              <BusinessCard
                label="谁会受损"
                content={parsed.business.whoLoses}
                accent="red"
              />
            )}
            {parsed.business.timing && (
              <BusinessCard
                label="时机判断"
                content={parsed.business.timing}
                accent="amber"
              />
            )}
          </div>
        </motion.section>
      )}

      {/* 🏢 商业化现状 */}
      {parsed.commercialization.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.5 }}
          className="space-y-4"
        >
          <SectionLabel accent="mint">🏢 商业化现状</SectionLabel>
          <div className="space-y-2.5">
            {parsed.commercialization.map((c, i) => (
              <div
                key={i}
                className="bg-mint-soft/50 border border-mint/15 rounded-lg px-4 py-3 text-[14px] leading-[1.7] text-ink-2"
              >
                {c}
              </div>
            ))}
          </div>
        </motion.section>
      )}

      {/* ⚠️ 常见误读 */}
      {parsed.misconceptions.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.52 }}
          className="space-y-4"
        >
          <SectionLabel accent="spark">⚠️ 常见误读</SectionLabel>
          <div className="space-y-2.5">
            {parsed.misconceptions.map((m, i) => (
              <div
                key={i}
                className="bg-red-soft border border-red-line rounded-lg px-4 py-3 text-[14px] leading-[1.7] text-ink-2"
              >
                {m}
              </div>
            ))}
          </div>
        </motion.section>
      )}

      {/* 金句 */}
      {parsed.quote && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.55 }}
          className="relative"
        >
          <div className="bg-violet-soft border-l-4 border-violet rounded-r-xl p-6 md:p-8">
            <p className="font-serif text-xl md:text-2xl leading-[1.5] text-ink font-medium">
              {parsed.quote}
            </p>
          </div>
        </motion.section>
      )}

      {/* 原文摘要 (Abstract + 中文翻译) */}
      {(parsed.abstractOriginal || parsed.abstractTranslation) && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.6 }}
          className="space-y-4"
        >
          <SectionLabel>📄 原文摘要</SectionLabel>
          {parsed.abstractOriginal && (
            <div className="border-l-2 border-line pl-4 py-1">
              <p className="text-[11px] text-ink-3 uppercase tracking-wider mb-2 font-mono">
                Abstract
              </p>
              <p className="text-[14px] leading-[1.75] text-ink-2 whitespace-pre-wrap font-serif italic">
                {parsed.abstractOriginal}
              </p>
            </div>
          )}
          {parsed.abstractTranslation && (
            <div className="border-l-2 border-spark pl-4 py-1">
              <p className="text-[11px] text-spark uppercase tracking-wider mb-2 font-mono">
                中文翻译
              </p>
              <p className="text-[15px] leading-[1.8] text-ink whitespace-pre-wrap">
                {parsed.abstractTranslation}
              </p>
            </div>
          )}
        </motion.section>
      )}

      {/* 原文链接 */}
      <motion.section
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.65 }}
        className="pt-6 border-t border-line"
      >
        <p className="text-xs text-ink-3 mb-2 uppercase tracking-wider">
          原文
        </p>
        <a
          href={paper.pdf_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-start gap-2 text-sm text-ink-2 hover:text-spark transition-colors group"
        >
          <span className="border-b border-dashed border-ink-3 group-hover:border-spark break-all">
            {paper.pdf_url}
          </span>
          <span className="text-ink-3 group-hover:text-spark">↗</span>
        </a>
      </motion.section>
    </div>
  );
}

function SectionLabel({
  children,
  accent,
}: {
  children: React.ReactNode;
  accent?: "spark" | "mint";
}) {
  const color =
    accent === "spark"
      ? "text-spark"
      : accent === "mint"
      ? "text-mint"
      : "text-ink-3";
  return (
    <h3
      className={`text-[11px] font-semibold uppercase tracking-[0.2em] ${color}`}
    >
      {children}
    </h3>
  );
}

function BusinessCard({
  label,
  content,
  accent,
}: {
  label: string;
  content: string;
  accent: "mint" | "red" | "amber";
}) {
  const styles = {
    mint: "bg-mint-soft border-mint/20 text-mint",
    // 用主题化红/琥珀三件套 (底/边框/字), 深色模式下自动切换为暗底浅字,
    // 避免 Tailwind 默认色板 (bg-red-50 等) 在深色模式下浅底浅字无法阅读
    red: "bg-red-soft border-red-line text-red-ink",
    amber: "bg-amber-soft border-amber-line text-amber-ink",
  }[accent];

  return (
    <div className={`border rounded-xl p-5 ${styles}`}>
      <div className="text-[11px] font-semibold uppercase tracking-widest mb-2">
        {label}
      </div>
      <p className="text-[15px] leading-[1.75] text-ink">{content}</p>
    </div>
  );
}
