/**
 * 前台定时任务调度器 (MVP 版)
 *
 * 限制: App 关闭就停. 后续可换 @capacitor-community/background-fetch 做真后台.
 * 启动时检查距上次执行是否 > interval, 是则立即跑一次.
 * 然后挂 setInterval 每 interval 跑一次.
 */
import { Preferences } from '@capacitor/preferences';
import { getConfig } from './config';
import { cmdAuto } from './ingest';

const KEY_LAST_RUN = 'last_auto_run_ts';
let timerId: ReturnType<typeof setInterval> | null = null;
let isRunning = false;

async function getLastRun(): Promise<number> {
  const { value } = await Preferences.get({ key: KEY_LAST_RUN });
  const ts = Number(value);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

async function setLastRun(ts: number): Promise<void> {
  await Preferences.set({ key: KEY_LAST_RUN, value: String(ts) });
}

/**
 * 执行一次 cmdAuto, 加锁防止重叠.
 * 失败不抛错, 只记日志 (定时任务不能让 App 崩).
 */
async function runOnceWithLock(): Promise<void> {
  if (isRunning) {
    console.log('[scheduler] 上次任务还在跑, 跳过');
    return;
  }
  isRunning = true;
  try {
    console.log('[scheduler] 开始执行定时任务');
    const r = await cmdAuto();
    await setLastRun(Date.now());
    console.log(
      `[scheduler] 完成: 已解读 ${r.before} → ${r.after} (新增 ${r.after - r.before}, 失败 ${r.failedCount})`
    );
  } catch (e) {
    // 失败也更新时间戳, 避免每次启动都重试
    await setLastRun(Date.now());
    console.error('[scheduler] 失败:', e instanceof Error ? e.message : e);
  } finally {
    isRunning = false;
  }
}

/**
 * 启动定时任务. 幂等, 多次调用安全.
 * 应该在 App 顶层 useEffect 里调用 (如 layout.tsx 的客户端 wrapper).
 */
export async function startScheduler(): Promise<void> {
  // 已有定时器, 先清掉
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }

  const cfg = await getConfig();
  if (!cfg.scheduleEnabled) {
    console.log('[scheduler] 定时任务未启用, 跳过');
    return;
  }

  const intervalMs = cfg.scheduleIntervalHours * 3600 * 1000;
  const lastRun = await getLastRun();
  const now = Date.now();
  const elapsed = now - lastRun;

  // 启动时检查: 距上次执行 > interval 则立即跑一次
  // (首次安装 lastRun=0, elapsed=now, 也会立即跑一次)
  if (elapsed >= intervalMs) {
    console.log(
      `[scheduler] 距上次执行 ${Math.round(elapsed / 1000 / 60)} 分钟, 立即执行`
    );
    // 不 await, 后台跑, 不阻塞 UI
    runOnceWithLock();
  } else {
    console.log(
      `[scheduler] 距上次执行 ${Math.round(elapsed / 1000 / 60)} 分钟, 等待 ${Math.round((intervalMs - elapsed) / 1000 / 60)} 分钟后执行`
    );
  }

  // 挂 interval
  timerId = setInterval(() => {
    runOnceWithLock();
  }, intervalMs);

  console.log(
    `[scheduler] 已启动, 每 ${cfg.scheduleIntervalHours} 小时执行一次`
  );
}

/**
 * 停止定时任务.
 */
export function stopScheduler(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
    console.log('[scheduler] 已停止');
  }
}

/**
 * 手动触发一次 (设置页"立即执行"按钮用).
 * 不受 isRunning 锁限制 (用户手动触发应该立即跑).
 */
export async function triggerNow(): Promise<void> {
  // 如果正在跑, 直接返回
  if (isRunning) {
    console.log('[scheduler] 正在跑, 跳过手动触发');
    return;
  }
  await runOnceWithLock();
}

/**
 * 获取调度器状态 (设置页展示用).
 */
export function getSchedulerStatus(): { isRunning: boolean; hasTimer: boolean } {
  return {
    isRunning,
    hasTimer: timerId !== null,
  };
}
