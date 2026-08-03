"use client";

import { useEffect } from "react";
import { startScheduler } from "@/lib/backend/scheduler";
import {
  defineBackgroundFetchTask,
  registerBackgroundFetch,
  handlePendingTaskRuns,
} from "@/lib/backend/backgroundTask";
import { getConfig } from "@/lib/backend/config";

/**
 * App 启动时:
 * 1. 启动前台定时任务调度器 (setInterval)
 * 2. 定义 + 注册真后台任务 (WorkManager)
 * 3. 补跑原生层 pending task runs
 */
export default function SchedulerBootstrap() {
  useEffect(() => {
    (async () => {
      // 1. 前台调度器
      startScheduler().catch((e) =>
        console.error("[scheduler] 启动失败:", e)
      );

      // 2. 真后台任务
      try {
        defineBackgroundFetchTask();
        const cfg = await getConfig();
        if (cfg.backgroundFetchEnabled) {
          const ok = await registerBackgroundFetch(cfg.backgroundFetchIntervalMin);
          console.log(`[bgTask] 启动注册: ${ok ? '成功' : '失败'}`);
        }
      } catch (e) {
        console.error("[bgTask] 启动注册失败:", e);
      }

      // 3. 补跑 pending task runs
      handlePendingTaskRuns().catch(() => {});
    })();
  }, []);

  return null;
}
