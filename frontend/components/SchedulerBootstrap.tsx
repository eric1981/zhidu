"use client";

import { useEffect } from "react";
import {
  defineBackgroundFetchTask,
  registerBackgroundFetch,
} from "@/lib/backend/backgroundTask";
import { getConfig } from "@/lib/backend/config";

/**
 * App 启动时注册定时调度 (WorkManager 后台任务).
 * app 前台 interpret 消化由 AppLifecycleWatcher 负责.
 * 补跑 pending task runs 也由 appLifecycle 的 setupAppLifecycle 负责.
 */
export default function SchedulerBootstrap() {
  useEffect(() => {
    (async () => {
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
    })();
  }, []);

  return null;
}
