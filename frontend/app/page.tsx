"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import PaperCard from "@/components/PaperCard";
import {
  fetchUnread,
  fetchFinished,
  fetchReading,
  fetchPapers,
  fetchUnreadCount,
  fetchFinishedCount,
  fetchReadingCount,
} from "@/lib/api";
import { hasApiKey } from "@/lib/backend/config";
import { initDb } from "@/lib/backend/db";
import { cmdAuto } from "@/lib/backend/ingest";
import { trackUserEvent } from "@/lib/backend/userProfile";
import type { Paper } from "@/lib/types";

const INITIAL_PAGE_SIZE = 12;
const PULL_THRESHOLD = 70;

export default function HomePage() {
  const router = useRouter();
  const [papers, setPapers] = useState<Paper[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [needSetup, setNeedSetup] = useState(false);
  const [feedTab, setFeedTab] = useState<"recommend" | "reading" | "finished">("recommend");

  // 搜索 & 收藏筛选
  const [searchQuery, setSearchQuery] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  // 下拉刷新
  const [refreshing, setRefreshing] = useState(false);
  const [refreshLog, setRefreshLog] = useState<string>("");
  const [pullDist, setPullDist] = useState(0);
  const pullStartY = useRef<number | null>(null);
  const pullDistRef = useRef(0);
  const refreshingRef = useRef(false);
  // 分页: offset (非随机 tab 用) + 已展示 id (推荐随机 tab 去重用)
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [noMore, setNoMore] = useState(false);
  const offsetRef = useRef(0);
  const shownIdsRef = useRef<string[]>([]);
  // 用于恢复信息流滚动位置: 点击进详情前存到 sessionStorage
  const scrollYRef = useRef(0);
  const restoredRef = useRef(false);

  const loadPapers = useCallback(async () => {
    try {
      // 重置分页状态 (tab/搜索/收藏切换时从头加载)
      offsetRef.current = 0;
      shownIdsRef.current = [];
      setNoMore(false);
      setLoadMoreError(null);
      // 搜索优先: 有搜索词时全局搜索整个论文库 (不受 tab 限制),
      // 总数由 countFiltered 精确统计
      if (searchQuery) {
        const data = await fetchPapers(INITIAL_PAGE_SIZE, 0, {
          search: searchQuery,
          onlyFavorites,
        });
        setPapers(data.items);
        setTotal(data.total);
        offsetRef.current = data.items.length;
        setError(null);
        return;
      }
      // 我的收藏: 优先查收藏的论文, 忽略 tab
      if (onlyFavorites) {
        const data = await fetchPapers(INITIAL_PAGE_SIZE, 0, {
          onlyFavorites: true,
        });
        setPapers(data.items);
        setTotal(data.total);
        offsetRef.current = data.items.length;
        setError(null);
        return;
      }
      if (feedTab === "recommend") {
        const [items, n] = await Promise.all([
          fetchUnread(INITIAL_PAGE_SIZE, true),
          fetchUnreadCount(),
        ]);
        setPapers(items);
        setTotal(n);
        // 记录首屏已展示的 id, 加载更多时排除, 避免随机推荐重复
        shownIdsRef.current = items.map((p) => p.arxiv_id);
      } else if (feedTab === "reading") {
        const [items, n] = await Promise.all([
          fetchReading(INITIAL_PAGE_SIZE),
          fetchReadingCount(),
        ]);
        setPapers(items);
        setTotal(n);
        offsetRef.current = items.length;
      } else if (feedTab === "finished") {
        const [items, n] = await Promise.all([
          fetchFinished(INITIAL_PAGE_SIZE),
          fetchFinishedCount(),
        ]);
        setPapers(items);
        setTotal(n);
        offsetRef.current = items.length;
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    }
  }, [searchQuery, onlyFavorites, feedTab]);

  /** 加载下一页 (追加到列表尾部) */
  const loadMore = useCallback(async () => {
    if (loadingMore || refreshingRef.current) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      let items: Paper[] = [];
      if (searchQuery) {
        // 搜索分页: 全局搜索 + 可选收藏限制
        const data = await fetchPapers(INITIAL_PAGE_SIZE, offsetRef.current, {
          search: searchQuery,
          onlyFavorites,
        });
        items = data.items;
      } else if (onlyFavorites) {
        const data = await fetchPapers(INITIAL_PAGE_SIZE, offsetRef.current, {
          onlyFavorites: true,
        });
        items = data.items;
      } else if (feedTab === "recommend") {
        // 随机推荐: 排除已展示的, 避免重复
        items = await fetchUnread(INITIAL_PAGE_SIZE, true, shownIdsRef.current);
      } else if (feedTab === "reading") {
        items = await fetchReading(INITIAL_PAGE_SIZE, offsetRef.current);
      } else if (feedTab === "finished") {
        items = await fetchFinished(INITIAL_PAGE_SIZE, offsetRef.current);
      }
      if (items.length === 0) {
        setNoMore(true);
        return;
      }
      setPapers((prev) => [...prev, ...items]);
      shownIdsRef.current.push(...items.map((p) => p.arxiv_id));
      offsetRef.current += items.length;
    } catch (e) {
      setLoadMoreError(e instanceof Error ? e.message : "加载更多失败");
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, searchQuery, onlyFavorites, feedTab]);

  const submitSearch = useCallback(() => {
    const value = searchInput.trim();
    setSearchQuery(value);
    if (value) {
      trackUserEvent({ event_type: "search", text_value: value }).catch(() => {
        // 行为学习失败不影响搜索
      });
    }
  }, [searchInput]);

  const handleRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setRefreshLog("→ 拉取最新论文并解读...");
    try {
      // 手动触发: forceFetch=true 绕过 30 分钟抓取间隔, 立刻能拉到 (含 HN)
      const r = await cmdAuto(true);
      const ok = r.after - r.before;
      const srcLabel = (r.source || "")
        .split("+")
        .map((s) =>
          s === "hackernews" ? "Hacker News" : s === "arxiv" ? "arXiv" : s
        )
        .join(" + ");
      const srcHint = r.source ? ` · 来源 ${srcLabel}` : "";
      const skippedHint = r.fetchSkippedReason
        ? ` · 抓取跳过(${r.fetchSkippedReason})`
        : "";
      if (r.failedCount > 0 && ok === 0) {
        setRefreshLog(
          `✗ 全部失败 (${r.failedCount} 篇): ${r.errors[0] || "未知"}`
        );
      } else {
        const hint = r.failedCount > 0 ? ` (失败 ${r.failedCount} 篇)` : "";
        setRefreshLog(
          `✓ 完成: 已解读 ${r.before} → ${r.after} (新增 ${ok} 篇${hint}${srcHint}${skippedHint})`
        );
      }
      await loadPapers();
    } catch (e) {
      setRefreshLog(
        "✗ 失败: " + (e instanceof Error ? e.message : String(e))
      );
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
      setTimeout(() => setRefreshLog(""), 8000);
    }
  }, [loadPapers]);

  // 下拉手势: 绑定到 window, 在 Capacitor WebView 里比 React onTouchXxx 可靠
  useEffect(() => {
    function onStart(e: TouchEvent) {
      if (window.scrollY === 0 && !refreshingRef.current) {
        pullStartY.current = e.touches[0].clientY;
      }
    }
    function onMove(e: TouchEvent) {
      if (pullStartY.current === null || refreshingRef.current) return;
      if (window.scrollY > 0) {
        pullStartY.current = null;
        pullDistRef.current = 0;
        setPullDist(0);
        return;
      }
      const delta = e.touches[0].clientY - pullStartY.current;
      if (delta > 0) {
        const d = Math.min(delta * 0.5, 100);
        pullDistRef.current = d;
        setPullDist(d);
        // 阻止页面跟随下拉
        if (delta > 8) e.preventDefault();
      }
    }
    function onEnd() {
      if (pullDistRef.current >= PULL_THRESHOLD && !refreshingRef.current) {
        handleRefresh();
      }
      pullStartY.current = null;
      pullDistRef.current = 0;
      setPullDist(0);
    }
    window.addEventListener("touchstart", onStart, { passive: false });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
    };
  }, [handleRefresh]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const ok = await hasApiKey().catch(() => false);
      if (cancelled) return;
      if (!ok) {
        setNeedSetup(true);
        router.replace("/settings");
        return;
      }
      await initDb().catch((e) => {
        console.warn("[home] initDb failed:", e);
      });
      await loadPapers();
      if (cancelled) return;
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [router, loadPapers]);

  // 实时记录信息流滚动位置到 ref (点击进详情前再写 sessionStorage)
  useEffect(() => {
    function onScroll() {
      scrollYRef.current = window.scrollY;
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // 拦截指向 /paper 详情页的链接点击, 进详情前存滚动位置到 sessionStorage
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const anchor = target.closest(
        'a[href^="/paper"]'
      ) as HTMLAnchorElement | null;
      if (!anchor) return;
      try {
        sessionStorage.setItem("feed_scroll_y", String(scrollYRef.current));
      } catch {
        // sessionStorage 在某些 WebView 可能受限, 忽略
      }
    }
    document.addEventListener("click", onClick, true); // capture 阶段, 早于 Link 跳转
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // papers 加载完成后, 恢复滚动位置 (从详情返回时)
  useEffect(() => {
    if (loading || papers.length === 0) return;
    if (restoredRef.current) return; // 只恢复一次
    restoredRef.current = true;
    try {
      const saved = sessionStorage.getItem("feed_scroll_y");
      if (saved !== null) {
        const y = Number(saved);
        if (Number.isFinite(y) && y > 0) {
          // 用 rAF 确保 DOM 已渲染, 再 scrollTo
          requestAnimationFrame(() => {
            window.scrollTo(0, y);
          });
        }
        // 读完后清除, 避免影响其他场景
        sessionStorage.removeItem("feed_scroll_y");
      }
    } catch {
      // ignore
    }
  }, [loading, papers]);

  const pullPct = Math.min(pullDist / PULL_THRESHOLD, 1);
  const pullLabel = pullDist >= PULL_THRESHOLD ? "松开即可刷新" : "下拉刷新";

  return (
    <main className="flex-1">
      {/* 下拉刷新指示器 */}
      {(pullDist > 0 || refreshing) && (
        <div
          className="text-center text-xs text-ink-3 font-mono overflow-hidden"
          style={{ height: refreshing ? 40 : pullDist }}
        >
          <div className="py-3">
            {refreshing ? "解读中..." : `${pullLabel} ${Math.round(pullPct * 100)}%`}
          </div>
        </div>
      )}

      {/* 顶部 Hero */}
      <header className="relative overflow-hidden border-b border-line">
        <div className="paper-gradient absolute inset-0 grain" />
        <div className="relative max-w-6xl mx-auto px-6 md:px-10 pt-16 pb-12 md:pt-24 md:pb-16">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-1 h-8 bg-spark rounded-full" />
              <span className="font-mono text-xs uppercase tracking-[0.3em] text-ink-2">
                arxiv · 人话翻译
              </span>
            </div>
            <h1 className="font-serif text-5xl md:text-7xl font-medium leading-[1.05] text-ink">
              纸读
              <span className="block text-3xl md:text-4xl text-ink-2 mt-3 font-normal">
                把硬核论文讲给普通人听
              </span>
            </h1>
            <p className="text-base md:text-lg text-ink-2 max-w-xl leading-relaxed">
              每一篇都用抖音式大白话重写一遍。
              <br />
              重点不是讲清楚论文, 是给你
              <span className="text-spark font-medium">灵感</span>和
              <span className="text-mint font-medium">商业洞察</span>。
            </p>
            <div className="flex items-center gap-4 pt-4 text-xs text-ink-3">
              <span>覆盖 cs.AI · cs.CL · cs.LG</span>
              <span>·</span>
              <span>每日更新</span>
              <span>·</span>
              <span>3 分钟读完一篇</span>
            </div>
          </div>
        </div>
      </header>

      {/* 信息流 */}
      <section className="max-w-6xl mx-auto px-6 md:px-10 py-12 md:py-16">
        <div className="flex items-baseline justify-between mb-8 flex-wrap gap-3">
          <h2 className="font-serif text-2xl md:text-3xl font-medium text-ink">
            {onlyFavorites ? "我的收藏" : "最新解读"}
          </h2>
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="px-4 py-2 rounded-full bg-spark text-white text-xs font-medium hover:bg-spark/90 transition-colors disabled:opacity-50"
            >
              {refreshing ? "拉取+解读中..." : "拉新 + 解读"}
            </button>
            <button
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`px-4 py-2 rounded-full text-xs font-medium transition-colors ${
                onlyFavorites
                  ? "bg-spark text-white"
                  : "border border-line bg-card text-ink-2 hover:bg-paper-2"
              }`}
            >
              {onlyFavorites ? "★ 我的收藏" : "☆ 我的收藏"}
            </button>
            <Link
              href="/brief"
              className="px-4 py-2 rounded-full border border-line bg-card text-ink-2 text-xs font-medium hover:bg-paper-2 transition-colors"
            >
              📅 今日
            </Link>
            <Link
              href="/settings"
              className="px-4 py-2 rounded-full border border-line bg-card text-ink-2 text-xs font-medium hover:bg-paper-2 transition-colors"
            >
              设置
            </Link>
            <span className="text-xs text-ink-3">共 {total} 篇</span>
          </div>
        </div>

        {/* 信息流标签页: 推荐 / 在读 / 已读 */}
        <div className="flex gap-2 mb-6 border-b border-line">
          {([
            { key: "recommend", label: "推荐" },
            { key: "reading", label: "在读" },
            { key: "finished", label: "已读" },
          ] as const).map((t) => (
            <button
              key={t.key}
              onClick={() => setFeedTab(t.key)}
              className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
                feedTab === t.key
                  ? "border-spark text-spark"
                  : "border-transparent text-ink-3 hover:text-ink-2"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* 搜索框 */}
        <div className="mb-6">
          <div className="flex gap-2">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  submitSearch();
                }
              }}
              placeholder="搜索标题 / 摘要 / 解读..."
              className="flex-1 px-4 py-2 rounded-lg border border-line bg-card text-ink text-sm focus:outline-none focus:border-spark"
            />
            <button
              onClick={submitSearch}
              className="px-4 py-2 rounded-lg bg-ink text-paper text-xs font-medium hover:bg-ink-2 transition-colors"
            >
              搜索
            </button>
            {(searchQuery || onlyFavorites) && (
              <button
                onClick={() => {
                  setSearchQuery("");
                  setSearchInput("");
                  setOnlyFavorites(false);
                }}
                className="px-3 py-2 rounded-lg border border-line bg-card text-ink-2 text-xs hover:bg-paper-2 transition-colors"
              >
                清除
              </button>
            )}
          </div>
        </div>

        {refreshLog && (
          <pre className="mb-6 p-3 rounded-lg bg-spark/5 border border-spark/20 text-xs font-mono text-ink-2 whitespace-pre-wrap">
            {refreshLog}
          </pre>
        )}

        {loading ? (
          <div className="text-center py-20">
            <p className="text-ink-2">加载中...</p>
          </div>
        ) : error ? (
          <div className="text-center py-20">
            <p className="text-ink-2 mb-2">加载失败</p>
            <p className="text-xs text-ink-3 font-mono">{error}</p>
          </div>
        ) : needSetup ? (
          <div className="text-center py-20">
            <p className="text-ink-2 mb-2">需要先配置 API Key</p>
            <p className="text-xs text-ink-3">正在跳转到设置页...</p>
          </div>
        ) : papers.length === 0 ? (
          <div className="text-center py-20 space-y-3">
            <p className="text-ink-2 mb-2">
              {searchQuery
                ? `没有找到包含 "${searchQuery}" 的论文`
                : onlyFavorites
                ? "还没有收藏任何论文"
                : "还没有解读内容"}
            </p>
            <p className="text-xs text-ink-3">
              {searchQuery
                ? "试试别的关键词, 或清除搜索条件"
                : onlyFavorites
                ? "在论文详情页点 ★ 收藏, 这里就能看到了"
                : "点击下方按钮, 立即拉取并解读最新论文"}
            </p>
            <div className="flex gap-3 justify-center pt-2">
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="px-4 py-2 rounded-full bg-spark text-white text-xs font-medium hover:bg-spark/90 transition-colors disabled:opacity-50"
              >
                {refreshing ? "解读中..." : "一键拉取 + 解读"}
              </button>
              <Link
                href="/settings"
                className="inline-block px-4 py-2 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors"
              >
                前往设置 →
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {papers.map((paper, i) => (
                <div key={paper.arxiv_id} className="relative">
                  <PaperCard paper={paper} index={i} />
                </div>
              ))}
            </div>

            {/* 分页加载更多 */}
            {papers.length > 0 &&
              (noMore || papers.length >= total ? (
                <div className="text-center py-10 text-xs text-ink-3 font-mono tracking-widest">
                  — 没有更多了 —
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 py-10">
                  {loadMoreError && (
                    <p className="text-xs text-red-500">{loadMoreError}</p>
                  )}
                  <button
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="px-6 py-2.5 rounded-full bg-ink text-paper text-sm font-medium hover:bg-ink-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loadingMore ? "加载中..." : "加载更多"}
                  </button>
                </div>
              ))}
          </>
        )}
      </section>

      <footer className="border-t border-line py-8">
        <div className="max-w-6xl mx-auto px-6 md:px-10 text-center text-xs text-ink-3">
          <p>
            纸读 · 用 LLM 把 arxiv 论文翻译成给普通人的科普 · 仅做技术原型
          </p>
        </div>
      </footer>
    </main>
  );
}
