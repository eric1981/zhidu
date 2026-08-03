/**
 * 全局配置: 从 Capacitor Preferences 读取 API key 等配置
 *
 * 对应 Python 端 backend/app/config.py
 */
import { Preferences } from '@capacitor/preferences';

export interface AppConfig {
  deepseekApiKey: string;
  deepseekModel: string;
  arxivBatchSize: number;
  arxivCategories: string[];
  scheduleEnabled: boolean;
  scheduleIntervalHours: number;
  readerProfile: string;
  readerInterests: string;
  // 真后台任务 (WorkManager): 后台只拉 metadata, 不跑 LLM
  backgroundFetchEnabled: boolean;
  backgroundFetchIntervalMin: number; // 分钟, 最小 15
  // 前台自动解读: app 回到前台时, 若有 pending, 自动触发 LLM 解读
  autoInterpretOnForeground: boolean;
}

// 默认值 (与 Python 端 config.py 保持一致)
export const DEFAULTS: AppConfig = {
  deepseekApiKey: '',
  deepseekModel: 'deepseek-v4-flash',
  arxivBatchSize: 10,
  // 默认覆盖更广的领域: CS + AI 相关 + 统计 + 数学 + 物理 + 生物 + 经济 + 金融
  arxivCategories: [
    'cs.AI', 'cs.CL', 'cs.CV', 'cs.LG', 'cs.MA', 'cs.NE', 'cs.RO', 'cs.SE', 'cs.SD', 'cs.HC',
    'stat.ML', 'stat.AP', 'stat.TH',
    'math.OC', 'math.ST', 'math.PR',
    'physics.comp-ph', 'physics.data-an',
    'q-bio.QM', 'q-bio.NC',
    'econ.EM', 'q-fin.CP', 'q-fin.ST',
  ],
  scheduleEnabled: true,
  scheduleIntervalHours: 6,
  readerProfile: '',
  readerInterests: '',
  // 真后台: 默认开, 6 小时 (360 分钟)
  backgroundFetchEnabled: true,
  backgroundFetchIntervalMin: 360,
  // 前台自动解读: 默认开
  autoInterpretOnForeground: true,
};

const KEY_API_KEY = 'deepseek_api_key';
const KEY_MODEL = 'deepseek_model';
const KEY_BATCH = 'arxiv_batch_size';
const KEY_CATEGORIES = 'arxiv_categories';
const KEY_SCHEDULE_ENABLED = 'schedule_enabled';
const KEY_SCHEDULE_HOURS = 'schedule_interval_hours';
const KEY_READER_PROFILE = 'reader_profile';
const KEY_READER_INTERESTS = 'reader_interests';
const KEY_BG_FETCH_ENABLED = 'bg_fetch_enabled';
const KEY_BG_FETCH_INTERVAL = 'bg_fetch_interval_min';
const KEY_AUTO_INTERPRET = 'auto_interpret_on_foreground';

async function readString(key: string, fallback: string): Promise<string> {
  const { value } = await Preferences.get({ key });
  return value === null || value === undefined ? fallback : value;
}

async function readNumber(key: string, fallback: number): Promise<number> {
  const v = await readString(key, '');
  if (v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

async function readBool(key: string, fallback: boolean): Promise<boolean> {
  const v = await readString(key, '');
  if (v === '') return fallback;
  return v === 'true' || v === '1';
}

async function readStringArray(
  key: string,
  fallback: string[]
): Promise<string[]> {
  const v = await readString(key, '');
  if (!v) return [...fallback];
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 读取 DeepSeek API key */
export async function getApiKey(): Promise<string> {
  return readString(KEY_API_KEY, DEFAULTS.deepseekApiKey);
}

/** 保存 DeepSeek API key */
export async function setApiKey(key: string): Promise<void> {
  await Preferences.set({ key: KEY_API_KEY, value: key });
}

/** 读取所有配置 */
export async function getConfig(): Promise<AppConfig> {
  const [apiKey, model, batch, cats, schedEnabled, schedHours, readerProfile, readerInterests,
          bgFetchEnabled, bgFetchIntervalMin, autoInterpretOnForeground] =
    await Promise.all([
      readString(KEY_API_KEY, DEFAULTS.deepseekApiKey),
      readString(KEY_MODEL, DEFAULTS.deepseekModel),
      readNumber(KEY_BATCH, DEFAULTS.arxivBatchSize),
      readStringArray(KEY_CATEGORIES, DEFAULTS.arxivCategories),
      readBool(KEY_SCHEDULE_ENABLED, DEFAULTS.scheduleEnabled),
      readNumber(KEY_SCHEDULE_HOURS, DEFAULTS.scheduleIntervalHours),
      readString(KEY_READER_PROFILE, DEFAULTS.readerProfile),
      readString(KEY_READER_INTERESTS, DEFAULTS.readerInterests),
      readBool(KEY_BG_FETCH_ENABLED, DEFAULTS.backgroundFetchEnabled),
      readNumber(KEY_BG_FETCH_INTERVAL, DEFAULTS.backgroundFetchIntervalMin),
      readBool(KEY_AUTO_INTERPRET, DEFAULTS.autoInterpretOnForeground),
    ]);
  // 如果读到的类别少于 10 个, 说明是旧配置, 用默认值覆盖
  let finalCats = cats;
  if (finalCats.length < 10) {
    finalCats = [...DEFAULTS.arxivCategories];
    // 同步写回 Preferences
    await Preferences.set({ key: KEY_CATEGORIES, value: finalCats.join(',') });
  }
  return {
    deepseekApiKey: apiKey,
    deepseekModel: model,
    arxivBatchSize: batch,
    arxivCategories: finalCats,
    scheduleEnabled: schedEnabled,
    scheduleIntervalHours: schedHours,
    readerProfile,
    readerInterests,
    backgroundFetchEnabled: bgFetchEnabled,
    backgroundFetchIntervalMin: bgFetchIntervalMin,
    autoInterpretOnForeground,
  };
}

/** 写入整份配置 (settings 页用) */
export async function setConfig(cfg: Partial<AppConfig>): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  if (cfg.deepseekApiKey !== undefined)
    tasks.push(Preferences.set({ key: KEY_API_KEY, value: cfg.deepseekApiKey }));
  if (cfg.deepseekModel !== undefined)
    tasks.push(Preferences.set({ key: KEY_MODEL, value: cfg.deepseekModel }));
  if (cfg.arxivBatchSize !== undefined)
    tasks.push(
      Preferences.set({ key: KEY_BATCH, value: String(cfg.arxivBatchSize) })
    );
  if (cfg.arxivCategories !== undefined)
    tasks.push(
      Preferences.set({
        key: KEY_CATEGORIES,
        value: cfg.arxivCategories.join(','),
      })
    );
  if (cfg.scheduleEnabled !== undefined)
    tasks.push(
      Preferences.set({
        key: KEY_SCHEDULE_ENABLED,
        value: cfg.scheduleEnabled ? 'true' : 'false',
      })
    );
  if (cfg.scheduleIntervalHours !== undefined)
    tasks.push(
      Preferences.set({
        key: KEY_SCHEDULE_HOURS,
        value: String(cfg.scheduleIntervalHours),
      })
    );
  if (cfg.readerProfile !== undefined)
    tasks.push(
      Preferences.set({ key: KEY_READER_PROFILE, value: cfg.readerProfile })
    );
  if (cfg.readerInterests !== undefined)
    tasks.push(
      Preferences.set({ key: KEY_READER_INTERESTS, value: cfg.readerInterests })
    );
  if (cfg.backgroundFetchEnabled !== undefined)
    tasks.push(
      Preferences.set({
        key: KEY_BG_FETCH_ENABLED,
        value: cfg.backgroundFetchEnabled ? 'true' : 'false',
      })
    );
  if (cfg.backgroundFetchIntervalMin !== undefined)
    tasks.push(
      Preferences.set({
        key: KEY_BG_FETCH_INTERVAL,
        value: String(cfg.backgroundFetchIntervalMin),
      })
    );
  if (cfg.autoInterpretOnForeground !== undefined)
    tasks.push(
      Preferences.set({
        key: KEY_AUTO_INTERPRET,
        value: cfg.autoInterpretOnForeground ? 'true' : 'false',
      })
    );
  await Promise.all(tasks);
}

/** API key 是否已配置 */
export async function hasApiKey(): Promise<boolean> {
  const k = await getApiKey();
  return !!k && k.trim().length > 0;
}
