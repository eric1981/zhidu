"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { initDb, getPaper } from "@/lib/backend/db";
import { downloadPdfBytes, getPdfjs } from "@/lib/backend/arxiv";
import { normalizeArxivId } from "@/lib/normalize";

/**
 * 内置 PDF 查看器: 下载 PDF 字节 → pdfjs 逐页渲染到 canvas.
 * 与解读共用一个 pdfjs 实例 + 本地 worker, 离线可用.
 */
function PdfViewerContent() {
  const searchParams = useSearchParams();
  const rawId = searchParams?.get("id") || "";
  let aid = "";
  try {
    aid = normalizeArxivId(rawId);
  } catch {
    aid = "";
  }

  const [paperTitle, setPaperTitle] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [numPages, setNumPages] = useState(0);
  const [rendered, setRendered] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pdfRef = useRef<{ destroy: () => Promise<void> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!aid) {
        setError("缺少论文 id");
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        await initDb().catch(() => {});
        const paper = await getPaper(aid);
        if (!paper) throw new Error(`找不到论文: ${aid}`);
        if (cancelled) return;
        setPaperTitle(paper.title);
        setPdfUrl(paper.pdf_url);

        const bytes = await downloadPdfBytes(paper.pdf_url);
        if (cancelled) return;

        const pdfjs = await getPdfjs();
        const pdf = await pdfjs.getDocument({ data: bytes }).promise;
        pdfRef.current = pdf;
        if (cancelled) {
          pdf.destroy();
          return;
        }
        setNumPages(pdf.numPages);

        // 逐页渲染到 canvas (串行, 避免内存峰值)
        const container = containerRef.current;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const maxW = Math.min(window.innerWidth - 32, 900);
        for (let i = 1; i <= pdf.numPages; i++) {
          if (cancelled) return;
          const page = await pdf.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const scale = maxW / base.width;
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = "w-full h-auto";

          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.scale(dpr, dpr);
          await page.render({ canvasContext: ctx, viewport }).promise;

          if (cancelled || !container) return;
          const wrap = document.createElement("div");
          wrap.className =
            "bg-white rounded-lg shadow-md overflow-hidden mb-4";
          wrap.appendChild(canvas);
          container.appendChild(wrap);
          setRendered(i);
        }
        setLoading(false);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "PDF 加载失败");
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      // 清理 pdf 实例 (卸载时释放内存)
      pdfRef.current?.destroy().catch(() => {});
      pdfRef.current = null;
      if (containerRef.current) {
        containerRef.current.innerHTML = "";
      }
    };
  }, [aid]);

  /** 在系统浏览器打开 PDF */
  async function openInBrowser() {
    if (!pdfUrl) return;
    try {
      const { Capacitor } = await import("@capacitor/core");
      if (Capacitor.isNativePlatform()) {
        const { Browser } = await import("@capacitor/browser");
        await Browser.open({ url: pdfUrl });
      } else {
        window.open(pdfUrl, "_blank", "noopener");
      }
    } catch (e) {
      setError("打开失败: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <main className="flex-1">
      {/* 顶部导航 */}
      <div className="border-b border-line sticky top-0 z-10 bg-card">
        <div className="max-w-3xl mx-auto px-6 md:px-8 py-4 flex items-center justify-between gap-3">
          <Link
            href={`/paper?id=${aid}`}
            className="group inline-flex items-center gap-2 text-sm text-ink-2 hover:text-ink transition-colors"
          >
            <span className="transition-transform group-hover:-translate-x-0.5">
              ←
            </span>
            <span>返回解读</span>
          </Link>
          <div className="flex items-center gap-3 min-w-0">
            {numPages > 0 && (
              <span className="text-xs text-ink-3 font-mono whitespace-nowrap">
                {rendered}/{numPages} 页
              </span>
            )}
            {pdfUrl && (
              <button
                onClick={openInBrowser}
                className="text-xs text-ink-2 hover:text-spark transition-colors whitespace-nowrap"
              >
                ↗ 浏览器打开
              </button>
            )}
            <span className="font-serif text-base font-medium text-ink whitespace-nowrap">
              原文 PDF
            </span>
          </div>
        </div>
      </div>

      <article className="max-w-3xl mx-auto px-6 md:px-8 py-8 md:py-12">
        {paperTitle && (
          <h1 className="font-serif text-xl md:text-2xl font-medium leading-[1.35] text-ink mb-6">
            {paperTitle}
          </h1>
        )}

        {loading && (
          <div className="text-center py-20">
            <p className="text-ink-2">
              {rendered > 0
                ? `正在渲染第 ${rendered} 页...`
                : "下载并解析 PDF 中..."}
            </p>
          </div>
        )}

        {error && (
          <div className="text-center py-20 space-y-4">
            <p className="text-ink-2 font-medium">PDF 加载失败</p>
            <p className="text-xs text-ink-3 font-mono">{error}</p>
            {pdfUrl && (
              <button
                onClick={openInBrowser}
                className="inline-block px-4 py-2 rounded-full bg-ink text-paper text-xs font-medium hover:bg-ink-2 transition-colors"
              >
                在浏览器打开
              </button>
            )}
          </div>
        )}

        {/* PDF 页面渲染区 */}
        <div ref={containerRef} className="space-y-0" />
      </article>
    </main>
  );
}

export default function PdfViewerPage() {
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
      <PdfViewerContent />
    </Suspense>
  );
}
