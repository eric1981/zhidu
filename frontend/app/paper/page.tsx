"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fetchPaper, fetchUnread } from "@/lib/api";
import {
  initDb,
  addFavorite,
  removeFavorite,
  isFavorite,
  updateReadingProgress,
  getReadingProgress,
} from "@/lib/backend/db";
import { processOne } from "@/lib/backend/ingest";
import { trackUserEvent } from "@/lib/backend/userProfile";
import InterpretationView from "@/components/InterpretationView";
import PaperCard from "@/components/PaperCard";
import { normalizeArxivId } from "@/lib/normalize";
import type { Paper } from "@/lib/types";

function PaperDetailContent() {
  const searchParams = useSearchParams();
  const rawId = searchParams?.get("id") || "";
  const aid = normalizeArxivId(rawId);

  const [paper, setPaper] = useState<Paper | null>(null);
  const [related, setRelated] = useState<Paper[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFav, setIsFav] = useState(false);
  const [readSeconds, setReadSeconds] = useState(0);
  const [scrollPct, setScrollPct] = useState(0);
  const [finished, setFinished] = useState(false);
  const [reinterpretting, setReinterpreting] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const readSecondsRef = useRef(0);  // 用于累加
  const scrollPctRef = useRef(0);    // 最新的 scroll pct
  const maxScrollPctRef = useRef(0); // 最大阅读进度 (只增不减, 用于显示和存库)

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!aid) {
        setError("缺少论文 id");
        setLoading(false);
        return;
      }
      setLoading(true);
      await initDb().catch(() => {
        /* 忽略, fetchPaper 内部还会再 init 一次 */
      });
      try {
        const p = await fetchPaper(aid);
        if (cancelled) return;
        setPaper(p);
        setError(null);
        trackUserEvent({
          event_type: "paper_open",
          arxiv_id: p.arxiv_id,
          source: p.source,
          categories: p.categories,
        }).catch(() => {});
        // 加载已有阅读进度
        try {
          const prog = await getReadingProgress(p.arxiv_id);
          if (prog && !cancelled) {
            setReadSeconds(prog.read_seconds);
            setFinished(prog.finished);
            readSecondsRef.current = prog.read_seconds;
            scrollPctRef.current = prog.scroll_pct;
            // 恢复最大进度: 已读完固定 100%, 否则用历史值
            if (prog.finished) {
              maxScrollPctRef.current = 1;
              setScrollPct(1);
            } else {
              maxScrollPctRef.current = prog.scroll_pct;
              setScrollPct(prog.scroll_pct);
            }
          }
        } catch {
          // ignore
        }
        // 收藏状态
        try {
          const fav = await isFavorite(p.arxiv_id);
          if (!cancelled) setIsFav(fav);
        } catch {
          // ignore
        }
        // 推荐阅读: 拉未读论文
        try {
          const items = await fetchUnread(10, true);
          if (cancelled) return;
          setRelated(items.filter((x) => x.arxiv_id !== aid).slice(0, 3));
        } catch {
          // 静默失败
        }
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "找不到这篇论文");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [aid]);

  async function toggleFavorite() {
    if (!paper) return;
    try {
      if (isFav) {
        await removeFavorite(paper.arxiv_id);
        setIsFav(false);
        trackUserEvent({
          event_type: "favorite_remove",
          arxiv_id: paper.arxiv_id,
          source: paper.source,
          categories: paper.categories,
        }).catch(() => {});
      } else {
        await addFavorite(paper.arxiv_id);
        setIsFav(true);
        trackUserEvent({
          event_type: "favorite_add",
          arxiv_id: paper.arxiv_id,
          source: paper.source,
          categories: paper.categories,
        }).catch(() => {});
      }
    } catch (e) {
      console.error("toggleFavorite failed:", e);
    }
  }

  async function handleReinterpret() {
    if (!paper || reinterpretting) return;
    if (!confirm("重新解读会覆盖现有解读, 确定吗?")) return;
    const origPaper = paper; // 闭包保留原值, 失败回滚用
    setReinterpreting(true);
    // 立即更新 UI 显示"解读中"
    setPaper({ ...paper, status: "processing", interpretation: null });
    try {
      await processOne(paper.arxiv_id, true);
      // 重新加载论文
      const updated = await fetchPaper(paper.arxiv_id);
      setPaper(updated);
      trackUserEvent({
        event_type: "reinterpret",
        arxiv_id: updated.arxiv_id,
        source: updated.source,
        categories: updated.categories,
        text_value: updated.status,
      }).catch(() => {});
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "重新解读失败";
      setError(msg);
      // processOne 失败时把 DB status 改成了 'failed', 但旧 interpretation 还在 DB 里没被清
      // 恢复 status 回 'done' 让 UI 能重新显示旧解读
      try {
        const { setStatus } = await import("@/lib/backend/db");
        await setStatus(origPaper.arxiv_id, "done");
        const restored = await fetchPaper(origPaper.arxiv_id);
        setPaper(restored);
      } catch {
        // DB 恢复也失败时, 用闭包里的 origPaper 兜底
        setPaper(origPaper);
      }
    } finally {
      setReinterpreting(false);
    }
  }

  /** 分享解读 (系统分享面板 / 剪贴板兜底) */
  async function handleShare() {
    if (!paper) return;
    try {
      const { buildShareText, shareText } = await import("@/lib/share");
      const text = buildShareText(paper);
      const res = await shareText(text, "纸读解读");
      if (res !== "cancelled") {
        trackUserEvent({
          event_type: "paper_share",
          arxiv_id: paper.arxiv_id,
          source: paper.source,
          categories: paper.categories,
        }).catch(() => {});
      }
      if (res === "copied") {
        setShareMsg("已复制到剪贴板");
        setTimeout(() => setShareMsg(null), 3000);
      }
    } catch (e) {
      setShareMsg(
        "分享失败: " + (e instanceof Error ? e.message : String(e))
      );
      setTimeout(() => setShareMsg(null), 3000);
    }
  }

  /** 在系统浏览器打开原文: arxiv 打开 abs 页, 其他来源打开原始链接 */
  async function openArxivPage() {
    if (!paper) return;
    const isArxiv = paper.source === "arxiv";
    const url = isArxiv
      ? `https://arxiv.org/abs/${paper.arxiv_id}`
      : paper.pdf_url;
    try {
      const { Capacitor } = await import("@capacitor/core");
      if (Capacitor.isNativePlatform()) {
        const { Browser } = await import("@capacitor/browser");
        await Browser.open({ url });
      } else {
        window.open(url, "_blank", "noopener");
      }
    } catch (e) {
      setShareMsg(
        "打开失败: " + (e instanceof Error ? e.message : String(e))
      );
      setTimeout(() => setShareMsg(null), 3000);
    }
  }

  // 监听 scroll, 每 3 秒存一次进度
  useEffect(() => {
    if (!paper) return;

    // 每 1 秒累加阅读时间
    const readTimer = setInterval(() => {
      readSecondsRef.current += 1;
    }, 1000);

    // scroll 监听
    let rafPending = false;
    function onScroll() {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      // 内容高度不足 200px (约一屏) 时不计算进度, 避免内容未渲染完就误判为已读完
      const pct = docHeight > 200 ? Math.min(scrollTop / docHeight, 1) : 0;
      scrollPctRef.current = pct;
      // 更新最大阅读进度 (只增不减)
      if (pct > maxScrollPctRef.current) {
        maxScrollPctRef.current = pct;
      }
      // 同步更新 state: 显示值 = 最大值, 已读完固定 100% (rAF 节流)
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          const displayPct =
            maxScrollPctRef.current >= 0.9 ? 1 : maxScrollPctRef.current;
          setScrollPct(displayPct);
        });
      }
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    // 延迟 1.5 秒后再计算初始进度, 等 markdown 内容渲染完
    setTimeout(() => {
      onScroll();
    }, 1500);

    // 每 3 秒存一次进度 (用最大值, 不回退)
    const saveTimer = setInterval(() => {
      updateReadingProgress(
        paper.arxiv_id,
        maxScrollPctRef.current,
        readSecondsRef.current,
        maxScrollPctRef.current >= 0.9
      ).catch(() => {});
    }, 3000);

    // 页面卸载时存一次 (用最大值)
    const saveBeforeUnload = () => {
      const finishedNow = maxScrollPctRef.current >= 0.9;
      updateReadingProgress(
        paper.arxiv_id,
        maxScrollPctRef.current,
        readSecondsRef.current,
        finishedNow
      ).catch(() => {});
      if (finishedNow) {
        trackUserEvent({
          event_type: "paper_finish",
          arxiv_id: paper.arxiv_id,
          source: paper.source,
          categories: paper.categories,
          value: readSecondsRef.current,
        }).catch(() => {});
      }
    };
    window.addEventListener("beforeunload", saveBeforeUnload);
    // Capacitor App 切后台也存一次
    window.addEventListener("pagehide", saveBeforeUnload);

    return () => {
      clearInterval(readTimer);
      clearInterval(saveTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("beforeunload", saveBeforeUnload);
      window.removeEventListener("pagehide", saveBeforeUnload);
      // 清理时存一次
      saveBeforeUnload();
    };
  }, [paper]);

  return (
    <main className="flex-1">
      {/* 顶部导航 */}
      <div className="border-b border-line sticky top-0 z-10 bg-card">
        <div className="max-w-3xl mx-auto px-6 md:px-8 py-4 flex items-center justify-between">
          <Link
            href="/"
            className="group inline-flex items-center gap-2 text-sm text-ink-2 hover:text-ink transition-colors"
          >
            <span className="transition-transform group-hover:-translate-x-0.5">
              ←
            </span>
            <span>返回信息流</span>
          </Link>
          <div className="flex items-center gap-3">
            {paper && paper.status === "done" && (
              <button
                onClick={handleReinterpret}
                disabled={reinterpretting}
                className="text-xs text-ink-2 hover:text-spark transition-colors disabled:opacity-50"
                title="重新解读 (会覆盖现有解读)"
              >
                {reinterpretting ? "解读中..." : "↻ 重新解读"}
              </button>
            )}
            {paper && scrollPct > 0 && (
              <span className="text-xs text-ink-3 font-mono">
                {finished || scrollPct >= 0.95 ? "已读完" : `${Math.round(scrollPct * 100)}%`}
              </span>
            )}
            {paper && (
              <button
                onClick={toggleFavorite}
                className="text-lg transition-transform hover:scale-110"
                title={isFav ? "取消收藏" : "收藏"}
              >
                {isFav ? "★" : "☆"}
              </button>
            )}
            <span className="font-serif text-base font-medium text-ink">
              纸读
            </span>
          </div>
        </div>
      </div>

      {/* 主体内容 */}
      <article className="max-w-3xl mx-auto px-6 md:px-8 py-12 md:py-20">
        {loading ? (
          <div className="text-center py-20">
            <p className="text-ink-2">加载中...</p>
          </div>
        ) : error || !paper ? (
          <div className="text-center py-20 space-y-2">
            <p className="text-ink-2 font-medium">
              {error || "找不到这篇论文"}
            </p>
            <Link
              href="/"
              className="inline-block mt-2 px-4 py-2 rounded-full bg-ink text-paper text-xs font-medium hover:bg-ink-2 transition-colors"
            >
              回首页
            </Link>
          </div>
        ) : paper.status !== "done" || !paper.interpretation ? (
          <div className="text-center py-20 space-y-2">
            <p className="text-ink-2 font-medium">
              {paper.status === "processing" ? "解读生成中..." : "尚未生成解读"}
            </p>
            <p className="text-xs text-ink-3">
              状态: {paper.status}
              {paper.error ? ` · 错误: ${paper.error}` : ""}
            </p>
          </div>
        ) : (
          <>
            {/* 原文 + 分享操作栏: arxiv 显示 PDF/arXiv 页, 其他来源显示原文链接 */}
            <div className="flex flex-wrap items-center gap-2 mb-8">
              {paper.source === "arxiv" ? (
                <>
                  <Link
                    href={`/paper/pdf?id=${paper.arxiv_id}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors"
                  >
                    📄 原文 PDF
                  </Link>
                  <button
                    onClick={openArxivPage}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors"
                  >
                    🔗 arXiv 页面
                  </button>
                </>
              ) : (
                <button
                  onClick={openArxivPage}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-line bg-card text-ink text-xs font-medium hover:bg-paper-2 transition-colors"
                >
                  🔗 原文链接
                </button>
              )}
              <button
                onClick={handleShare}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-spark text-white text-xs font-medium hover:bg-spark/90 transition-colors"
              >
                ↗ 分享解读
              </button>
              {shareMsg && (
                <span className="text-xs text-mint">{shareMsg}</span>
              )}
            </div>
            <InterpretationView paper={paper} />
          </>
        )}
      </article>

      {/* 相关推荐 */}
      {related.length > 0 && (
        <section className="border-t border-line bg-paper-2/50">
          <div className="max-w-6xl mx-auto px-6 md:px-10 py-12 md:py-16">
            <h2 className="font-serif text-xl md:text-2xl font-medium text-ink mb-6">
              推荐阅读
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {related.map((p, i) => (
                <PaperCard key={p.arxiv_id} paper={p} index={i} />
              ))}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

export default function PaperDetailPage() {
  return (
    <Suspense
      fallback={
        <main className="flex-1">
          <div className="text-center py-20">
            <p className="text-ink-2">加载中...</p>
          </div>
        </main>
      }
    >
      <PaperDetailContent />
    </Suspense>
  );
}
