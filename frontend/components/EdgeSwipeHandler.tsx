"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

const EDGE_WIDTH = 30;      // 左边缘检测宽度
const SWIPE_THRESHOLD = 80; // 触发返回的滑动距离
const SWIPE_MAX = 120;       // 滑动指示器最大宽度

/**
 * 左边缘右滑返回手势.
 * 只在详情页 /paper 生效.
 */
export default function EdgeSwipeHandler() {
  const pathname = usePathname();
  const router = useRouter();
  const startY = useRef<number | null>(null);
  const startX = useRef<number | null>(null);
  const curDist = useRef(0);
  const [pullDist, setPullDist] = useState(0);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (pathname !== "/paper") {
      setActive(false);
      return;
    }
    setActive(true);

    function onStart(e: TouchEvent) {
      const t = e.touches[0];
      // 只在左边缘开始
      if (t.clientX < EDGE_WIDTH) {
        startX.current = t.clientX;
        startY.current = t.clientY;
        curDist.current = 0;
      }
    }
    function onMove(e: TouchEvent) {
      if (startX.current === null) return;
      const t = e.touches[0];
      const dx = t.clientX - startX.current;
      const dy = Math.abs(t.clientY - (startY.current ?? 0));
      // 水平滑动为主 (dx > dy * 1.5) 且向右
      if (dx > 0 && dx > dy * 1.5) {
        const d = Math.min(dx, SWIPE_MAX);
        curDist.current = d;
        setPullDist(d);
        // 阻止页面滚动
        if (dx > 8) e.preventDefault();
      }
    }
    function onEnd() {
      if (curDist.current >= SWIPE_THRESHOLD) {
        router.replace("/");
      }
      startX.current = null;
      startY.current = null;
      curDist.current = 0;
      setPullDist(0);
    }

    window.addEventListener("touchstart", onStart, { passive: false });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [pathname, router]);

  if (!active || pullDist <= 0) return null;

  const pct = Math.min(pullDist / SWIPE_THRESHOLD, 1);
  return (
    <div
      className="fixed top-0 left-0 bottom-0 z-50 pointer-events-none"
      style={{
        width: `${pullDist}px`,
        background: "linear-gradient(to right, rgba(0,0,0,0.08), rgba(0,0,0,0))",
        transition: pullDist > 0 ? "none" : "width 0.2s ease-out",
      }}
    >
      <div
        className="absolute top-1/2 -translate-y-1/2 left-2 w-8 h-8 rounded-full bg-white shadow-md flex items-center justify-center"
        style={{ opacity: pct }}
      >
        <span className="text-ink text-sm">←</span>
      </div>
    </div>
  );
}
