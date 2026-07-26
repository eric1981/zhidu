/**
 * DeepSeek LLM 客户端
 *
 * 移植自 Python 端 backend/app/llm_client.py
 * 用 @capacitor/http (CapacitorHttp) 绕过浏览器 CORS 限制, 直连 DeepSeek API.
 */
import { CapacitorHttp, HttpResponse } from '@capacitor/core';
import type { ChatMessage } from './prompts';

const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

export interface LlmCallOptions {
  apiKey: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

/**
 * 调用 DeepSeek chat/completions 生成解读.
 *
 * 对应 Python generate_interpretation.
 */
export async function generateInterpretation(
  messages: ChatMessage[],
  apiKey: string,
  model: string = 'deepseek-v4-flash'
): Promise<string> {
  if (!apiKey) {
    throw new Error('缺少 DEEPSEEK_API_KEY, 请在设置中配置');
  }

  console.log(`[llm] 调用 DeepSeek (${model}), 生成解读中...`);

  const response: HttpResponse = await CapacitorHttp.post({
    url: `${DEEPSEEK_BASE_URL}/chat/completions`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    data: {
      model,
      messages,
      temperature: 0.8,
      max_tokens: 8000,
      stream: false,
    },
    // DeepSeek 通常返回较快, 给宽松一点
    connectTimeout: 30000,
    readTimeout: 300000,
  });

  if (response.status >= 400) {
    const body =
      typeof response.data === 'string'
        ? response.data
        : JSON.stringify(response.data);
    throw new Error(
      `DeepSeek API 错误 ${response.status}: ${body.slice(0, 500)}`
    );
  }

  const data = response.data as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };

  if (data.error) {
    throw new Error(`DeepSeek 返回错误: ${data.error.message || '未知错误'}`);
  }
  if (!data.choices || !data.choices[0]?.message?.content) {
    throw new Error('DeepSeek 返回为空, 请稍后重试');
  }

  return data.choices[0].message!.content!.trim();
}
