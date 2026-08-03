/**
 * 真后台任务调度 (基于 @capgo/capacitor-background-task)
 *
 * 策略: 后台只拉 metadata 入库 (cmdFetch, 轻量 ~5秒), 不跑 LLM 解读.
 * LLM 解读留前台, 用户打开 app 时自动触发 (见 appLifecycle.ts).
 *
 * 这样避开:
 *  - WorkManager periodic worker 10 分钟限制
 *  - WebView 依赖 (app 被 kill 后 JS 不执行)
 *  - LLM 长任务在后台不可靠
 */
import { BackgroundTask, BackgroundTaskResult, BackgroundTaskStatus, NativeBackgroundTask } from '@capgo/capacitor-background-task';
import { Preferences } from '@capacitor/preferences';
import { maybeFetchMeta } from './ingest';

const TASK_NAME = 'zhidu-bg-fetch';
const KEY_LAST_BG_FETCH = 'last_bg_fetch_ts';
const KEY_LAST_BG_RESULT = 'last_bg_fetch_result';

let _taskDefined = false;
let _registering = false;

async function getLastBgFetch(): Promise<number> {
  const { value } = await Preferences.get({ key: KEY_LAST_BG_FETCH });
  const ts = Number(value);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

async function setLastBgFetch(ts: number, result: string): Promise<void> {
  await Preferences.set({ key: KEY_LAST_BG_FETCH, value: String(ts) });
  await Preferences.set({ key: KEY_LAST_BG_RESULT, value: result });
}

/** 定义后台任务回调 (全局作用域调用一次). 只抓 meta, 不跑 LLM. 带积压+间隔检查. */
export function defineBackgroundFetchTask(): void {
  if (_taskDefined) return;
  _taskDefined = true;

  BackgroundTask.defineTask(TASK_NAME, async (event) => {
    console.log(`[bgTask] 后台任务触发: taskId=${event.taskId} test=${event.test ?? false}`);
    try {
      const r = await maybeFetchMeta();
      const msg = r.skipped
        ? `跳过: ${r.reason}`
        : `新增 ${r.newCount} 篇 (共 ${r.total})`;
      console.log(`[bgTask] ${msg}`);
      await setLastBgFetch(Date.now(), msg);
      return BackgroundTaskResult.Success;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('[bgTask] 抓取失败:', msg);
      await setLastBgFetch(Date.now(), `失败: ${msg}`);
      return BackgroundTaskResult.Failed;
    }
  });

  console.log('[bgTask] 后台任务回调已定义');
}

/** 注册周期性后台任务. @param intervalMinutes 间隔分钟数 (Android 最小 15) */
export async function registerBackgroundFetch(intervalMinutes: number): Promise<boolean> {
  if (_registering) return false;
  _registering = true;
  try {
    defineBackgroundFetchTask();

    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTaskStatus.Restricted) {
      console.warn('[bgTask] 后台任务被系统限制, 无法注册');
      return false;
    }

    // 先取消旧的, 再注册新的
    try {
      await BackgroundTask.unregisterTaskAsync(TASK_NAME);
    } catch {
      // 忽略: 可能本来就没注册
    }

    const minutes = Math.max(15, Math.floor(intervalMinutes));
    await BackgroundTask.registerTaskAsync(TASK_NAME, {
      minimumInterval: minutes,
      requiresNetwork: true,
    });
    console.log(`[bgTask] 已注册, 间隔 ${minutes} 分钟`);
    return true;
  } catch (e) {
    console.error('[bgTask] 注册失败:', e instanceof Error ? e.message : e);
    return false;
  } finally {
    _registering = false;
  }
}

/** 取消后台任务. */
export async function unregisterBackgroundFetch(): Promise<void> {
  try {
    await BackgroundTask.unregisterTaskAsync(TASK_NAME);
    console.log('[bgTask] 已取消');
  } catch (e) {
    console.warn('[bgTask] 取消失败:', e instanceof Error ? e.message : e);
  }
}

/** 查询后台任务是否已注册. */
export async function isBackgroundFetchRegistered(): Promise<boolean> {
  try {
    return await BackgroundTask.isTaskRegisteredAsync(TASK_NAME);
  } catch {
    return false;
  }
}

/** 获取后台任务状态 (设置页展示用). */
export async function getBackgroundFetchStatus(): Promise<{
  registered: boolean;
  available: boolean;
  lastRunTs: number;
  lastResult: string;
}> {
  const [registered, status] = await Promise.all([
    isBackgroundFetchRegistered(),
    BackgroundTask.getStatusAsync().catch(() => BackgroundTaskStatus.Restricted),
  ]);
  const { value: lastResult } = await Preferences.get({ key: KEY_LAST_BG_RESULT });
  const lastRunTs = await getLastBgFetch();
  return {
    registered,
    available: status === BackgroundTaskStatus.Available,
    lastRunTs,
    lastResult: lastResult ?? '',
  };
}

/** 触发一次后台任务用于测试 (开发用, 立即执行). */
export async function triggerBackgroundFetchForTesting(): Promise<boolean> {
  try {
    return await BackgroundTask.triggerTaskWorkerForTestingAsync();
  } catch (e) {
    console.error('[bgTask] 测试触发失败:', e instanceof Error ? e.message : e);
    return false;
  }
}

/** 处理原生层在 JS 就绪前记录的 pending task runs. app 启动时调用. */
export async function handlePendingTaskRuns(): Promise<void> {
  try {
    const pending = await BackgroundTask.getPendingTaskRunsAsync();
    if (pending.length === 0) return;
    console.log(`[bgTask] 有 ${pending.length} 个 pending task runs, 补跑`);
    for (const task of pending) {
      try {
        const r = await maybeFetchMeta();
        const msg = r.skipped
          ? `跳过: ${r.reason}`
          : `新增 ${r.newCount} 篇 (共 ${r.total})`;
        await setLastBgFetch(Date.now(), msg);
        await NativeBackgroundTask.finish({
          taskId: task.taskId,
          result: BackgroundTaskResult.Success,
        });
      } catch (e) {
        await NativeBackgroundTask.finish({
          taskId: task.taskId,
          result: BackgroundTaskResult.Failed,
        });
      }
    }
  } catch {
    // ignore
  }
}
