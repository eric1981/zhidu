/**
 * App 前后台切换监听
 *
 * 关键: CapacitorHttp 是原生 OkHttp, 网络请求本身在后台能继续;
 * JS promise 链会暂停, 但回到前台后会恢复.
 * 所以不需要复杂的原生后台插件, 只要确保 appStateChange 时能正确恢复状态.
 */
import { App } from '@capacitor/app';
import { getConfig } from './config';
import { getSchedulerStatus } from './scheduler';
import { Preferences } from '@capacitor/preferences';

const KEY_LAST_RUN = 'last_auto_run_ts';

async function getLastRun(): Promise<number> {
  const { value } = await Preferences.get({ key: KEY_LAST_RUN });
  const ts = Number(value);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

let _listenerSetup = false;

/**
 * 设置 appStateChange 监听. 幂等, 多次调用安全.
 * 应该在 App 顶层 useEffect 里调用 (如 AppLifecycleWatcher 组件).
 */
export async function setupAppLifecycle(): Promise<void> {
  if (_listenerSetup) return;
  _listenerSetup = true;

  App.addListener('appStateChange', async ({ isActive }) => {
    // 只在 app 回到前台时处理
    if (!isActive) return;
    console.log('[lifecycle] app 回到前台');

    try {
      const cfg = await getConfig();
      if (!cfg.scheduleEnabled) {
        console.log('[lifecycle] 定时任务未启用, 跳过');
        return;
      }

      // a. 如果有正在运行的 cmdAuto (isRunning), 不重新启动
      //    JS promise 链回到前台后会自动恢复, 这里只记日志
      const status = getSchedulerStatus();
      if (status.isRunning) {
        console.log(
          '[lifecycle] 检测到 cmdAuto 仍在运行, 等待其自动恢复 (不重新启动)'
        );
        return;
      }

      // b. 如果距上次执行 > interval, 触发一次 cmdAuto
      const lastRun = await getLastRun();
      const now = Date.now();
      const elapsed = now - lastRun;
      const intervalMs = cfg.scheduleIntervalHours * 3600 * 1000;
      if (elapsed >= intervalMs) {
        console.log(
          `[lifecycle] 距上次执行 ${Math.round(elapsed / 1000 / 60)} 分钟, 触发一次 cmdAuto`
        );
        const { triggerNow } = await import('./scheduler');
        await triggerNow().catch((e) => {
          console.error('[lifecycle] 触发失败:', e);
        });
      } else {
        console.log(
          `[lifecycle] 距上次执行 ${Math.round(elapsed / 1000 / 60)} 分钟, 未到间隔, 跳过`
        );
      }
    } catch (e) {
      console.error('[lifecycle] 处理 appStateChange 失败:', e);
    }
  });

  console.log('[lifecycle] appStateChange 监听已设置');
}
