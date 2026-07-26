/** 把 URL / 完整 id 转为纯 arxiv id (前端版本, 用于路由参数清洗) */
export function normalizeArxivId(input: string): string {
  if (!input) return "";
  const m = input.match(/(\d{4}\.\d{4,5})(v\d+)?/);
  return m ? m[0] : input;
}
