/**
 * App 前后台切换监听
 *
 * 职责:
 * 1. 回到前台时, 若距上次定时任务 > interval, 触发一次 (复用原 scheduler 逻辑)
 * 2. 回到前台时, 若 autoInterpretOnForeground 开启且有 pending 论文, 自动触发解读
 * 3. app 启动时补跑原生层记录的 pending background task runs
 */
import { App } from '@capacitor/app';
import { getConfig } from './config';
import { getSchedulerStatus } from './scheduler';
import { Preferences } from '@capacitor/preferences';
import { listPending } from './db';
import { cmdInterpret } from './ingest';
import { handlePendingTaskRuns } from './backgroundTask';

const KEY_LAST_RUN = 'last_auto_run_ts';
// 前台自动解读去重: 防止短时间内重复触发
let _autoInterpretRunning = false;
let _lastAutoInterpretTs = 0;
// 启动时补跑一次 pending task runs
let _startupHandled = false;

async function getLastRun(): Promise<number> {
  const { value } = await Preferences.get({ key: KEY_LAST_RUN });
  const ts = Number(value);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

let _listenerSetup = false;

/**
 * 前台自动解读: 检测 pending, 若有则触发 cmdInterpret.
 * 带去重: 同一次前台会话只触发一次, 且距离上次 >10 分钟.
 */
async function maybeAutoInterpret(): Promise<void> {
  try {
    const cfg = await getConfig();
    if (!cfg.autoInterpretOnForeground) return;
    if (!cfg.deepseekApiKey) return; // 没 API key 没法解读

    // 去重: 正在跑则跳过
    if (_autoInterpretRunning) {
      console.log('[lifecycle] 自动解读正在跑, 跳过');
      return;
    }
    // 去重: 距上次 <10 分钟则跳过
    const now = Date.now();
    if (now - _lastAutoInterpretTs < 10 * 60 * 1000) {
      console.log('[lifecycle] 距上次自动解读 <10 分钟, 跳过');
      return;
    }

    const pending = await listPending(1);
    if (pending.length === 0) {
      console.log('[lifecycle] 无 pending 论文, 跳过自动解读');
      return;
    }

    console.log('[lifecycle] 检测到 pending 论文, 触发自动解读');
    _autoInterpretRunning = true;
    _lastAutoInterpretTs = now;
    // 后台跑, 不阻塞 UI
    cmdInterpret(10)
      .then((r) => {
        console.log(`[lifecycle] 自动解读完成: 成功 ${r.success}/${r.total}, 失败 ${r.failed}`);
      })
      .catch((e) => {
        console.error('[lifecycle] 自动解读失败:', e instanceof Error ? e.message : e);
      })
      .finally(() => {
        _autoInterpretRunning = false;
      });
  } catch (e) {
    console.error('[lifecycle] maybeAutoInterpret 异常:', e);
  }
}

/**
 * 设置 appStateChange 监听. 幂等, 多次调用安全.
 */
export async function setupAppLifecycle(): Promise<void> {
  if (_listenerSetup) return;
  _listenerSetup = true;

  // 启动时补跑原生层 pending task runs (只跑一次)
  if (!_startupHandled) {
    _startupHandled = true;
    handlePendingTaskRuns().catch((e) => {
      console.warn('[lifecycle] 补跑 pending task runs 失败:', e);
    });
  }

  App.addListener('appStateChange', async ({ isActive }) => {
    if (!isActive) return;
    console.log('[lifecycle] app 回到前台');

    try {
      const cfg = await getConfig();

      // 1. 定时任务逻辑 (原 scheduler 触发)
      if (cfg.scheduleEnabled) {
        const status = getSchedulerStatus();
        if (status.isRunning) {
          console.log('[lifecycle] cmdAuto 仍在运行, 等待恢复');
        } else {
          const lastRun = await getLastRun();
          const now = Date.now();
          const elapsed = now - lastRun;
          const intervalMs = cfg.scheduleIntervalHours * 3600 * 1000;
          if (elapsed >= intervalMs) {
            console.log(`[lifecycle] 距上次执行 ${Math.round(elapsed / 1000 / 60)} 分钟, 触发 cmdAuto`);
            const { triggerNow } = await import('./scheduler');
            triggerNow().catch((e) => console.error('[lifecycle] 触发失败:', e));
          }
        }
      }

      // 2. 前台自动解读 (新增)
      await maybeAutoInterpret();
    } catch (e) {
      console.error('[lifecycle] 处理 appStateChange 失败:', e);
    }
  });

  console.log('[lifecycle] appStateChange 监听已设置');
}
