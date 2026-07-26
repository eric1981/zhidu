"use client";

import { useEffect } from "react";
import { setupAppLifecycle } from "@/lib/backend/appLifecycle";

/**
 * 监听 app 前后台切换, 回到前台时恢复调度器状态.
 * 放在 layout.tsx 顶层, 只跑一次.
 */
export default function AppLifecycleWatcher() {
  useEffect(() => {
    setupAppLifecycle().catch((e) => {
      console.error("[lifecycle] 设置监听失败:", e);
    });
  }, []);

  return null;
}
