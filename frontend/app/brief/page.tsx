"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PaperCard from "@/components/PaperCard";
import {
  initDb,
  listTodayPapers,
  countToday,
  countFinished,
  countReading,
  countFavorites,
  listRecentProgress,
  type ReadingProgressWithTitle,
} from "@/lib/backend/db";
import type { Paper } from "@/lib/types";

/** 今日速览 (每日简报): 今日新增解读 + 阅读统计 + 继续阅读 */
export default function BriefPage() {
  const [todayPapers, setTodayPapers] = useState<Paper[]>([]);
  const [todayCount, setTodayCount] = useState<number | null>(null);
  const [finishedCount, setFinishedCount] = useState<number | null>(null);
  const [readingCount, setReadingCount] = useState<number | null>(null);
  const [favCount, setFavCount] = useState<number | null>(null);
  const [recent, setRecent] = useState<ReadingProgressWithTitle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        await initDb().catch(() => {});
        const [today, tCount, fCount, rCount, fav, rec] = await Promise.all([
          listTodayPapers(30),
          countToday(),
          countFinished(),
          countReading(),
          countFavorites(),
          listRecentProgress(5),
        ]);
        if (cancelled) return;
        setTodayPapers(today);
        setTodayCount(tCount);
        setFinishedCount(fCount);
        setReadingCount(rCount);
        setFavCount(fav);
        setRecent(rec);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "加载失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const today = new Date();
  const dateLabel = `${today.getMonth() + 1} 月 ${today.getDate()} 日 · ${
    ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][today.getDay()]
  }`;

  return (
    <main className="flex-1">
      {/* 顶部导航 */}
      <div className="border-b border-line sticky top-0 z-10 bg-card">
        <div className="max-w-6xl mx-auto px-6 md:px-10 py-4 flex items-center justify-between">
          <Link
            href="/"
            className="group inline-flex items-center gap-2 text-sm text-ink-2 hover:text-ink transition-colors"
          >
            <span className="transition-transform group-hover:-translate-x-0.5">
              ←
            </span>
            <span>返回信息流</span>
          </Link>
          <span className="font-serif text-base font-medium text-ink">
            纸读 · 今日速览
          </span>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 md:px-10 py-10 md:py-14">
        {/* 头部 */}
        <header className="mb-8">
          <h1 className="font-serif text-3xl md:text-4xl font-medium text-ink">
            今日速览
          </h1>
          <p className="text-sm text-ink-3 mt-1">{dateLabel}</p>
        </header>

        {error && (
          <div className="text-center py-10">
            <p className="text-ink-2">{error}</p>
          </div>
        )}

        {/* 统计卡 */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-10">
          {(
            [
              { label: "今日新解读", value: todayCount, accent: "text-spark" },
              { label: "累计读完", value: finishedCount, accent: "text-mint" },
              { label: "在读中", value: readingCount, accent: "text-ink" },
              { label: "收藏", value: favCount, accent: "text-spark" },
            ] as const
          ).map((s) => (
            <div
              key={s.label}
              className="rounded-xl border border-line bg-card p-4"
            >
              <p className="text-xs text-ink-3 uppercase tracking-wider">
                {s.label}
              </p>
              <p
                className={`font-serif text-3xl font-medium mt-1 ${s.accent}`}
              >
                {s.value === null ? "—" : s.value}
              </p>
            </div>
          ))}
        </section>

        {/* 继续阅读 */}
        {recent.length > 0 && (
          <section className="mb-10">
            <h2 className="font-serif text-xl md:text-2xl font-medium text-ink mb-4">
              继续阅读
            </h2>
            <div className="space-y-2.5">
              {recent.map((r) => (
                <Link
                  key={r.arxiv_id}
                  href={`/paper?id=${r.arxiv_id}`}
                  className="block rounded-xl border border-line bg-card px-4 py-3 hover:bg-paper-2 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-ink line-clamp-1">
                      {r.title || r.arxiv_id}
                    </span>
                    <span className="text-xs text-ink-3 font-mono whitespace-nowrap shrink-0">
                      {Math.round(r.scroll_pct * 100)}%
                    </span>
                  </div>
                  <div className="mt-2 h-1 rounded-full bg-paper-2 overflow-hidden">
                    <div
                      className="h-full bg-spark rounded-full"
                      style={{
                        width: `${Math.min(Math.round(r.scroll_pct * 100), 100)}%`,
                      }}
                    />
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* 今日新增解读 */}
        <section>
          <h2 className="font-serif text-xl md:text-2xl font-medium text-ink mb-4">
            今日新增解读
            {todayCount ? ` (${todayCount})` : ""}
          </h2>
          {loading ? (
            <div className="text-center py-10">
              <p className="text-ink-2">加载中...</p>
            </div>
          ) : todayPapers.length === 0 ? (
            <div className="text-center py-16 space-y-3">
              <p className="text-ink-2 mb-2">今天还没有新解读</p>
              <p className="text-xs text-ink-3">
                回首页点"拉新 + 解读", 新内容会自动出现在这里
              </p>
              <Link
                href="/"
                className="inline-block px-4 py-2 rounded-full bg-spark text-white text-xs font-medium hover:bg-spark/90 transition-colors"
              >
                去拉新 →
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {todayPapers.map((p, i) => (
                <PaperCard key={p.arxiv_id} paper={p} index={i} />
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
