"use client";

import { useEffect } from "react";
import { startScheduler } from "@/lib/backend/scheduler";

/**
 * App 启动时启动定时任务调度器.
 * 放在 layout.tsx 顶层, 只跑一次.
 */
export default function SchedulerBootstrap() {
  useEffect(() => {
    startScheduler().catch((e) => {
      console.error("[scheduler] 启动失败:", e);
    });
  }, []);

  return null;
}
