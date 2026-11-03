/**
 * LLM 客户端 (DeepSeek / 智谱 GLM 等多厂商)
 *
 * 移植自 Python 端 backend/app/llm_client.py
 * 用 @capacitor/http (CapacitorHttp) 绕过浏览器 CORS 限制, 直连 LLM API.
 * 支持多厂商模型, 按模型预设 (config.MODEL_PRESETS) 路由 base_url.
 */
import { CapacitorHttp, HttpResponse } from '@capacitor/core';
import type { ChatMessage } from './prompts';
import { resolveModelPreset } from './config';

/** 根据模型 id 解析 API base_url (找不到预设时回退默认) */
export function resolveBaseUrl(model: string): string {
  return resolveModelPreset(model).baseUrl;
}

/** 模型预设显示名 (设置页用) */
export function resolveModelLabel(model: string): string {
  return resolveModelPreset(model).label;
}

export interface LlmCallOptions {
  apiKey: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

/** 通用文本调用, 供受控 agent 的中间步骤复用. */
export async function generateText(
  messages: ChatMessage[],
  options: LlmCallOptions
): Promise<string> {
  if (!options.apiKey) {
    throw new Error('缺少 API Key, 请在设置中配置');
  }

  const model = options.model || 'deepseek-v4-flash';
  const preset = resolveModelPreset(model);
  console.log(`[llm] 调用 ${preset.label} (${model})...`);

  const response: HttpResponse = await CapacitorHttp.post({
    url: `${preset.baseUrl}/chat/completions`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.apiKey}`,
    },
    data: {
      model,
      messages,
      thinking: { type: 'disabled' },
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 4096,
      stream: false,
    },
    connectTimeout: 30000,
    readTimeout: 300000,
  });

  if (response.status >= 400) {
    const body =
      typeof response.data === 'string'
        ? response.data
        : JSON.stringify(response.data);
    throw new Error(
      `LLM API 错误 ${response.status}: ${body.slice(0, 500)}`
    );
  }

  const data = response.data as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (data.error) {
    throw new Error(`LLM 返回错误: ${data.error.message || '未知错误'}`);
  }
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM 返回为空, 请稍后重试');
  return content.trim();
}

function parseJsonObject(raw: string): unknown {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) {
      throw new Error('LLM 未返回有效 JSON');
    }
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      throw new Error('LLM 返回 JSON 无法解析');
    }
  }
}

/** 结构化 JSON 调用. 不依赖厂商专有 response_format, 兼容当前多厂商配置. */
export async function generateStructuredJson<T>(
  messages: ChatMessage[],
  apiKey: string,
  model: string,
  options: Pick<LlmCallOptions, 'temperature' | 'maxTokens'> = {}
): Promise<T> {
  const raw = await generateText(messages, {
    apiKey,
    model,
    temperature: options.temperature ?? 0.1,
    maxTokens: options.maxTokens ?? 5000,
  });
  return parseJsonObject(raw) as T;
}

/**
 * 调用 LLM chat/completions 生成解读.
 * 按模型预设路由到对应厂商的 /chat/completions 端点.
 *
 * 对应 Python generate_interpretation.
 */
export async function generateInterpretation(
  messages: ChatMessage[],
  apiKey: string,
  model: string = 'deepseek-v4-flash'
): Promise<string> {
  return generateText(messages, {
    apiKey,
    model,
    temperature: 0.8,
    maxTokens: 8192,
  });
}

/**
 * 验证 API Key 是否有效 (按模型预设路由 /models 端点, 不消耗 token).
 * 注意: 部分厂商无 /models 端点 (如智谱), 返回 404 时视为无法判定 (network),
 * 不阻塞保存.
 * @returns 'ok' | 'invalid' | 'network'
 */
export async function validateApiKey(
  apiKey: string,
  model: string = 'deepseek-v4-flash'
): Promise<'ok' | 'invalid' | 'network'> {
  if (!apiKey) return 'invalid';
  const baseUrl = resolveModelPreset(model).baseUrl;
  try {
    const res: HttpResponse = await CapacitorHttp.get({
      url: `${baseUrl}/models`,
      headers: { Authorization: `Bearer ${apiKey}` },
      connectTimeout: 10000,
      readTimeout: 10000,
    });
    if (res.status === 200) return 'ok';
    if (res.status === 401 || res.status === 403) return 'invalid';
    return 'network'; // 5xx / 404 等无法判定, 不阻塞保存
  } catch {
    return 'network';
  }
}
