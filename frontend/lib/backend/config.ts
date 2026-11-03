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
  readerProfile: string;
  readerInterests: string;
  // 定时调度 (WorkManager): app 关闭后仍按间隔拉 metadata 入库 (不跑 LLM).
  // app 在前台时由 appLifecycle 的前台消化定时器持续 interpret pending.
  backgroundFetchEnabled: boolean;
  backgroundFetchIntervalMin: number; // 分钟, 最小 15
  // 前台自动解读: app 在前台时, 每分钟检查 pending 并自动 interpret
  autoInterpretOnForeground: boolean;
  // 深色模式: 'system' 跟随系统 | 'light' 浅色 | 'dark' 深色
  themeMode: 'system' | 'light' | 'dark';
  // 解读风格: 'douyin' 抖音版 | 'tech' 技术版 | 'academic' 学术版
  interpretationStyle: 'douyin' | 'tech' | 'academic';
  // 内容来源: arxiv 论文 / hackernews 热帖 (勾选多个时每次拉新轮换一个来源)
  sources: Array<'arxiv' | 'hackernews'>;
}

/**
 * LLM 模型预设: id 存到 Preferences, baseUrl 用于 API 路由.
 * 支持多厂商 (DeepSeek / 智谱 GLM 免费模型等), 每个模型有自己的 API 端点.
 */
export interface ModelPreset {
  id: string;
  label: string;
  baseUrl: string;
  note: string;
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'deepseek-v4-flash',
    label: 'DeepSeek V4 Flash',
    baseUrl: 'https://api.deepseek.com',
    note: '默认, 速度快',
  },
  {
    id: 'deepseek-chat',
    label: 'DeepSeek Chat (V3)',
    baseUrl: 'https://api.deepseek.com',
    note: '通用对话模型',
  },
  {
    id: 'glm-4-flash',
    label: 'GLM-4-Flash (免费)',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    note: '智谱免费模型, 省钱',
  },
];

/** 根据模型 id 找预设, 找不到时回退到默认 DeepSeek 端点 */
export function resolveModelPreset(modelId: string): ModelPreset {
  return (
    MODEL_PRESETS.find((m) => m.id === modelId) || MODEL_PRESETS[0]
  );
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
  readerProfile: '',
  readerInterests: '',
  // 定时调度: 默认开, 6 小时 (360 分钟)
  backgroundFetchEnabled: true,
  backgroundFetchIntervalMin: 360,
  // 前台自动解读: 默认开
  autoInterpretOnForeground: true,
  // 深色模式: 默认跟随系统
  themeMode: 'system',
  // 解读风格: 默认抖音版
  interpretationStyle: 'douyin',
  // 内容来源: 默认仅 arxiv (可在设置页开启 Hacker News)
  sources: ['arxiv'],
};

const KEY_API_KEY = 'deepseek_api_key';
const KEY_MODEL = 'deepseek_model';
const KEY_BATCH = 'arxiv_batch_size';
const KEY_CATEGORIES = 'arxiv_categories';
const KEY_READER_PROFILE = 'reader_profile';
const KEY_READER_INTERESTS = 'reader_interests';
const KEY_BG_FETCH_ENABLED = 'bg_fetch_enabled';
const KEY_BG_FETCH_INTERVAL = 'bg_fetch_interval_min';
const KEY_AUTO_INTERPRET = 'auto_interpret_on_foreground';
const KEY_THEME_MODE = 'theme_mode';
const KEY_INTERPRETATION_STYLE = 'interpretation_style';
const KEY_SOURCES = 'sources';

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
  const [apiKey, model, batch, cats, readerProfile, readerInterests,
          bgFetchEnabled, bgFetchIntervalMin, autoInterpretOnForeground, themeMode, interpretationStyle, sources] =
    await Promise.all([
      readString(KEY_API_KEY, DEFAULTS.deepseekApiKey),
      readString(KEY_MODEL, DEFAULTS.deepseekModel),
      readNumber(KEY_BATCH, DEFAULTS.arxivBatchSize),
      readStringArray(KEY_CATEGORIES, DEFAULTS.arxivCategories),
      readString(KEY_READER_PROFILE, DEFAULTS.readerProfile),
      readString(KEY_READER_INTERESTS, DEFAULTS.readerInterests),
      readBool(KEY_BG_FETCH_ENABLED, DEFAULTS.backgroundFetchEnabled),
      readNumber(KEY_BG_FETCH_INTERVAL, DEFAULTS.backgroundFetchIntervalMin),
      readBool(KEY_AUTO_INTERPRET, DEFAULTS.autoInterpretOnForeground),
      readString(KEY_THEME_MODE, DEFAULTS.themeMode),
      readString(KEY_INTERPRETATION_STYLE, DEFAULTS.interpretationStyle),
      readStringArray(KEY_SOURCES, DEFAULTS.sources),
    ]);
  // 如果读到的类别少于 10 个, 说明是旧配置, 用默认值覆盖
  let finalCats = cats;
  if (finalCats.length < 10) {
    finalCats = [...DEFAULTS.arxivCategories];
    // 同步写回 Preferences
    await Preferences.set({ key: KEY_CATEGORIES, value: finalCats.join(',') });
  }
  // 校验 themeMode 值, 防止 Preferences 里存了脏值
  const finalThemeMode: AppConfig['themeMode'] =
    themeMode === 'dark' || themeMode === 'light' || themeMode === 'system'
      ? themeMode
      : DEFAULTS.themeMode;
  // 校验解读风格
  const finalStyle: AppConfig['interpretationStyle'] =
    interpretationStyle === 'tech' || interpretationStyle === 'academic'
      ? interpretationStyle
      : 'douyin';
  // 校验来源 (只保留合法值, 空则回退 arxiv)
  const validSources = sources.filter(
    (s) => s === 'arxiv' || s === 'hackernews'
  );
  const finalSources: AppConfig['sources'] =
    validSources.length > 0 ? validSources : ['arxiv'];
  return {
    deepseekApiKey: apiKey,
    deepseekModel: model,
    arxivBatchSize: batch,
    arxivCategories: finalCats,
    readerProfile,
    readerInterests,
    backgroundFetchEnabled: bgFetchEnabled,
    backgroundFetchIntervalMin: bgFetchIntervalMin,
    autoInterpretOnForeground,
    themeMode: finalThemeMode,
    interpretationStyle: finalStyle,
    sources: finalSources,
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
  if (cfg.themeMode !== undefined)
    tasks.push(
      Preferences.set({ key: KEY_THEME_MODE, value: cfg.themeMode })
    );
  if (cfg.interpretationStyle !== undefined)
    tasks.push(
      Preferences.set({ key: KEY_INTERPRETATION_STYLE, value: cfg.interpretationStyle })
    );
  if (cfg.sources !== undefined)
    tasks.push(
      Preferences.set({ key: KEY_SOURCES, value: cfg.sources.join(',') })
    );
  await Promise.all(tasks);
}

/** API key 是否已配置 */
export async function hasApiKey(): Promise<boolean> {
  const k = await getApiKey();
  return !!k && k.trim().length > 0;
}
