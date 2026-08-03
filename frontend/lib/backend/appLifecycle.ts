/**
 * App 前后台切换监听
 *
 * 职责:
 * 1. app 在前台时, 持续消化 pending 论文 (每分钟检查一次, 有 pending 就 interpret)
 * 2. 回到前台时, 立即检查一次 pending 并启动持续消化
 * 3. app 启动时补跑原生层记录的 pending background task runs
 *
 * 定时抓取新论文 meta 的职责由 backgroundTask.ts (WorkManager) 负责,
 * app 关闭后仍按 backgroundFetchIntervalMin 间隔拉 meta.
 */
import { App } from '@capacitor/app';
import { getConfig } from './config';
import { listPending } from './db';
import { cmdInterpret, isInterpretRunning } from './ingest';
import { handlePendingTaskRuns } from './backgroundTask';

// 前台持续消化 pending 的 interval
let _foregroundTimer: ReturnType<typeof setInterval> | null = null;
// 启动时补跑一次 pending task runs
let _startupHandled = false;

let _listenerSetup = false;

/**
 * 前台自动解读: 检测 pending, 若有则触发 cmdInterpret.
 * 互斥靠 cmdInterpret 内部的 _interpretRunning 锁, 防重叠.
 */
async function maybeAutoInterpret(): Promise<void> {
  try {
    const cfg = await getConfig();
    if (!cfg.autoInterpretOnForeground) return;
    if (!cfg.deepseekApiKey) return; // 没 API key 没法解读

    // cmdInterpret 内部锁: 正在跑则跳过
    if (isInterpretRunning()) {
      return;
    }

    const pending = await listPending(1);
    if (pending.length === 0) {
      return;
    }

    console.log('[lifecycle] 检测到 pending 论文, 触发自动解读');
    // 后台跑, 不阻塞 UI. cmdInterpret 内部 _interpretRunning 锁防重叠.
    cmdInterpret(10)
      .then((r) => {
        console.log(`[lifecycle] 自动解读完成: 成功 ${r.success}/${r.total}, 失败 ${r.failed}`);
      })
      .catch((e) => {
        console.error('[lifecycle] 自动解读失败:', e instanceof Error ? e.message : e);
      });
  } catch (e) {
    console.error('[lifecycle] maybeAutoInterpret 异常:', e);
  }
}

/**
 * 启动前台 pending 消化定时器 (每分钟检查一次).
 */
function startForegroundDigest(): void {
  if (_foregroundTimer !== null) return; // 已在跑
  console.log('[lifecycle] 启动前台 pending 消化 (每 60 秒检查)');
  _foregroundTimer = setInterval(() => {
    maybeAutoInterpret().catch((e) => {
      console.error('[lifecycle] 前台消化检查异常:', e);
    });
  }, 60 * 1000);
}

/**
 * 停止前台 pending 消化定时器.
 */
function stopForegroundDigest(): void {
  if (_foregroundTimer !== null) {
    clearInterval(_foregroundTimer);
    _foregroundTimer = null;
    console.log('[lifecycle] 停止前台 pending 消化');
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
    if (isActive) {
      console.log('[lifecycle] app 回到前台');
      try {
        // 立即检查一次 pending, 然后挂定时器持续消化
        await maybeAutoInterpret();
        startForegroundDigest();
      } catch (e) {
        console.error('[lifecycle] 处理 appStateChange 失败:', e);
      }
    } else {
      // app 进入后台: 停止前台消化 (后台不跑 LLM, 由 backgroundTask 只拉 meta)
      console.log('[lifecycle] app 进入后台');
      stopForegroundDigest();
    }
  });

  // 启动时默认在前台, 挂上前台消化定时器
  startForegroundDigest();

  console.log('[lifecycle] appStateChange 监听已设置');
}
