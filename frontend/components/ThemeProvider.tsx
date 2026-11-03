"use client";

import { useEffect, useRef } from "react";
import { getConfig } from "@/lib/backend/config";
import { applyTheme, readCachedTheme } from "@/lib/theme";

/**
 * 主题应用器:
 * 1. 挂载时先用 localStorage 缓存的模式即时生效 (layout 的内联脚本已经做了,
 *    这里兜底再同步一次, 防止内联脚本被禁用)
 * 2. 读取 Preferences 里的真实配置并应用 (含跟随系统时的 prefers-color-scheme 监听)
 */
export default function ThemeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const mqRef = useRef<MediaQueryList | null>(null);

  useEffect(() => {
    let disposed = false;
    let mqCleanup: (() => void) | null = null;

    // 立即应用缓存模式 (首帧前 layout 内联脚本已做, 这里对非首帧挂载兜底)
    const cached = readCachedTheme();
    if (cached) applyTheme(cached);

    (async () => {
      const cfg = await getConfig().catch(() => null);
      if (disposed) return;
      const mode = cfg?.themeMode ?? "system";
      applyTheme(mode);

      // 跟随系统时监听系统主题变化
      if (mode === "system" && typeof window !== "undefined") {
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        mqRef.current = mq;
        const onChange = () => applyTheme("system");
        mq.addEventListener?.("change", onChange);
        mqCleanup = () => mq.removeEventListener?.("change", onChange);
      }
    })();

    return () => {
      disposed = true;
      mqCleanup?.();
    };
  }, []);

  return <>{children}</>;
}
