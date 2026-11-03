/**
 * 本地用户画像:
 * - 事件是原始行为, 短期保留在 SQLite
 * - 画像是压缩结果, 用于抓取类别、来源和解读风格的轻量决策
 *
 * 不上传行为数据, 也不把整篇论文内容写入画像.
 */
import {
  getTasteProfile,
  listUserEvents,
  recordUserEvent,
  saveTasteProfile,
  type TasteProfile,
  type UserEvent,
  type UserEventType,
} from './db';

const PROFILE_EVENT_LIMIT = 300;
const MAX_SEARCH_TERMS = 12;

function bump(
  map: Record<string, number>,
  key: string | undefined,
  amount: number
): void {
  if (!key) return;
  map[key] = (map[key] || 0) + amount;
}

function decay(value: number, factor = 0.97): number {
  return Math.max(0, value * factor);
}

function normalizeWeights(
  weights: Record<string, number>
): Record<string, number> {
  const values = Object.values(weights);
  const max = Math.max(...values, 1);
  return Object.fromEntries(
    Object.entries(weights)
      .map(([key, value]) => [key, Math.round((value / max) * 100) / 100] as const)
      .filter(([, value]) => (value as number) > 0.05)
  );
}

function normalizeSearchTerm(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[，。！？、；：,.!?;:()[\]{}"'`]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

/**
 * 从最近事件重算画像.
 *
 * 权重设计:
 * - 收藏/读完: 强正反馈
 * - 打开: 弱正反馈
 * - 取消收藏: 负反馈
 * - 搜索: 只影响关键词记忆, 不直接改变类别偏好
 */
export function deriveTasteProfile(events: UserEvent[]): TasteProfile {
  const categoryWeights: Record<string, number> = {};
  const sourceWeights: Record<string, number> = {};
  const styleWeights: Record<string, number> = {};
  const searchCounts: Record<string, number> = {};
  let readSecondsSum = 0;
  let readSecondsCount = 0;
  let finishCount = 0;
  let openCount = 0;

  // 最近事件权重略高, 但不会让一次行为立刻改变推荐.
  events
    .slice()
    .reverse()
    .forEach((event, index) => {
      const recency = Math.pow(0.985, index);
      const base =
        event.event_type === 'favorite_add'
          ? 3
          : event.event_type === 'paper_finish'
            ? 2.5
            : event.event_type === 'favorite_remove'
              ? -2
              : event.event_type === 'paper_open'
                ? 0.5
                : 0;
      const amount = base * recency;

      for (const category of event.categories || []) {
        bump(categoryWeights, category, amount);
      }
      bump(sourceWeights, event.source, amount);

      if (event.event_type === 'reinterpret' && event.text_value) {
        bump(styleWeights, event.text_value, 1.5 * recency);
      }
      if (event.event_type === 'search' && event.text_value) {
        const term = normalizeSearchTerm(event.text_value);
        if (term) bump(searchCounts, term, recency);
      }
      if (event.event_type === 'paper_open') openCount += 1;
      if (event.event_type === 'paper_finish') {
        finishCount += 1;
        if (typeof event.value === 'number' && event.value > 0) {
          readSecondsSum += event.value;
          readSecondsCount += 1;
        }
      }
    });

  const preferredSearchTerms = Object.entries(searchCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SEARCH_TERMS)
    .map(([term]) => term);

  return {
    version: 1,
    totalEvents: events.length,
    categoryWeights: normalizeWeights(categoryWeights),
    sourceWeights: normalizeWeights(sourceWeights),
    styleWeights: normalizeWeights(styleWeights),
    preferredReadSeconds:
      readSecondsCount > 0 ? Math.round(readSecondsSum / readSecondsCount) : 0,
    preferredCompletionRate:
      openCount > 0 ? Math.round((finishCount / openCount) * 100) / 100 : 0,
    preferredSearchTerms,
    updatedAt: new Date().toISOString(),
  };
}

/** 写入事件并刷新画像. 事件失败不应阻塞阅读流程. */
export async function trackUserEvent(
  event: Omit<UserEvent, 'event_type'> & { event_type: UserEventType }
): Promise<void> {
  await recordUserEvent(event);
  const events = await listUserEvents(PROFILE_EVENT_LIMIT);
  await saveTasteProfile(deriveTasteProfile(events));
}

/** 读取画像供抓取和 agent 使用. */
export async function loadTasteProfile(): Promise<TasteProfile> {
  return getTasteProfile();
}

/** 对候选类别做加权抽样, 保留一部分探索空间. */
export function selectCategoriesByTaste(
  categories: string[],
  profile: TasteProfile,
  min = 3,
  max = 5
): string[] {
  if (categories.length <= min) return [...categories];
  const count = Math.min(
    categories.length,
    min + Math.floor(Math.random() * (max - min + 1))
  );
  const weights = profile.categoryWeights;
  const scored = categories.map((category) => {
    const preference = weights[category] ?? 0;
    const exploration = Math.random() * 0.45;
    return { category, score: preference * 0.75 + exploration };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, count).map((item) => item.category);
}

/** 让来源选择同时兼顾偏好和探索, 没有画像时退回轮换策略. */
export function chooseSourceByTaste(
  sources: string[],
  profile: TasteProfile,
  lastSource?: string
): string {
  if (sources.length <= 1) return sources[0];
  const candidates = sources.filter((source) => source !== lastSource);
  const pool = candidates.length > 0 ? candidates : sources;
  const weights = pool.map((source) => ({
    source,
    score: (profile.sourceWeights[source] ?? 0) + Math.random() * 0.35,
  }));
  weights.sort((a, b) => b.score - a.score);
  return weights[0]?.source || pool[0];
}

export function decayProfileForUnusedSignals(profile: TasteProfile): TasteProfile {
  return {
    ...profile,
    categoryWeights: Object.fromEntries(
      Object.entries(profile.categoryWeights).map(([key, value]) => [
        key,
        decay(value),
      ])
    ),
    sourceWeights: Object.fromEntries(
      Object.entries(profile.sourceWeights).map(([key, value]) => [
        key,
        decay(value),
      ])
    ),
  };
}
