"""DeepSeek LLM 客户端 (复用自 P0)"""
from openai import OpenAI
from app.config import DEEPSEEK_API_KEY, DEEPSEEK_MODEL

_client = None


def _get_client() -> OpenAI:
    global _client
    if _client is None:
        if not DEEPSEEK_API_KEY:
            raise RuntimeError("缺少 DEEPSEEK_API_KEY, 请在 .env 中配置")
        _client = OpenAI(api_key=DEEPSEEK_API_KEY, base_url="https://api.deepseek.com")
    return _client


def generate_interpretation(messages: list, model: str = None) -> str:
    if model is None:
        model = DEEPSEEK_MODEL
    client = _get_client()
    print(f"[llm] 调用 DeepSeek ({model}), 生成解读中...")
    resp = client.chat.completions.create(
        model=model,
        messages=messages,
        temperature=0.8,
        max_tokens=3500,
        stream=False,
    )
    return resp.choices[0].message.content.strip()
