import type { ParsedInterpretation } from "./types";

/**
 * 解析 LLM 输出的解读文本, 按 【标签】 分段
 *
 * 输入示例:
 * 【钩子】
 * xxx
 *
 * 【论文在讲啥】
 * xxx
 *
 * 【💡 灵感】
 * 1. xxx
 * 2. xxx
 * 3. xxx
 *
 * 【💰 商业洞察】
 * - 谁能赚钱: xxx
 * - 谁会受损: xxx
 * - 时机判断: xxx
 *
 * 【金句】
 * xxx
 */
export function parseInterpretation(raw: string): ParsedInterpretation {
  const result: ParsedInterpretation = {
    hook: "",
    summary: "",
    authorBackground: "",
    keyConcepts: [],
    sparks: [],
    business: {},
    commercialization: [],
    misconceptions: [],
    quote: "",
    abstractOriginal: "",
    abstractTranslation: "",
  };

  if (!raw) return result;

  // 按段落标签切分
  const sections = splitSections(raw);

  for (const { tag, content } of sections) {
    const clean = content.trim();
    if (tag.includes("钩子")) {
      result.hook = clean;
    } else if (tag.includes("论文在讲啥") || tag.includes("讲啥")) {
      result.summary = clean;
    } else if (tag.includes("作者背景")) {
      result.authorBackground = clean;
    } else if (tag.includes("关键概念")) {
      result.keyConcepts = parseKeyConcepts(clean);
    } else if (tag.includes("灵感")) {
      result.sparks = parseSparks(clean);
    } else if (tag.includes("商业洞察")) {
      result.business = parseBusiness(clean);
    } else if (tag.includes("商业化现状")) {
      result.commercialization = parseListLines(clean);
    } else if (tag.includes("常见误读") || tag.includes("误读")) {
      result.misconceptions = parseListLines(clean);
    } else if (tag.includes("金句")) {
      result.quote = clean;
    } else if (tag.includes("原文摘要") || tag.includes("摘要")) {
      const { original, translation } = parseAbstract(clean);
      result.abstractOriginal = original;
      result.abstractTranslation = translation;
    }
  }

  return result;
}

function splitSections(raw: string): { tag: string; content: string }[] {
  const out: { tag: string; content: string }[] = [];
  const re = /【([^】]+)】\s*\n?([\s\S]*?)(?=\n【[^】]+】|$)/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    out.push({ tag: m[1], content: m[2] });
  }
  return out;
}

function parseSparks(content: string): string[] {
  // 支持 1. / 2. / 3. 或 - / * 列表
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const sparks: string[] = [];
  for (const line of lines) {
    // 去掉行首的标号 "1." / "-" / "*"
    const text = line.replace(/^[\d]+[.、)]\s*/, "").replace(/^[-*]\s*/, "");
    if (text) sparks.push(text);
  }
  return sparks;
}

function parseBusiness(content: string): {
  whoMakes?: string;
  whoLoses?: string;
  timing?: string;
} {
  const result: { whoMakes?: string; whoLoses?: string; timing?: string } = {};
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    // 去掉行首 -
    const text = line.replace(/^[-*]\s*/, "");
    if (text.startsWith("谁能赚钱")) {
      result.whoMakes = text.replace(/^谁能赚钱\s*[:：]\s*/, "");
    } else if (text.startsWith("谁会受损")) {
      result.whoLoses = text.replace(/^谁会受损\s*[:：]\s*/, "");
    } else if (text.startsWith("时机判断")) {
      result.timing = text.replace(/^时机判断\s*[:：]\s*/, "");
    }
  }
  return result;
}

// 解析通用列表行 (用于商业化现状、常见误读等)
function parseListLines(content: string): string[] {
  return content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^[-*]\s*/, "").replace(/^\d+[.、)]\s*/, ""))
    .filter(Boolean);
}

// 解析关键概念: 每行 "名称: 解释" 或 "名称 — 解释"
function parseKeyConcepts(content: string): { name: string; explanation: string }[] {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const concepts: { name: string; explanation: string }[] = [];
  for (const line of lines) {
    // 去掉行首的列表符号
    const text = line.replace(/^[-*]\s*/, "");
    // 支持 "名称: 解释" / "名称：解释" / "名称 — 解释"
    const m = text.match(/^([^:：—\-]+?)\s*[:：—]\s*(.+)$/);
    if (m) {
      concepts.push({ name: m[1].trim(), explanation: m[2].trim() });
    } else if (text) {
      // 无冒号分隔时, 整行作为 name, explanation 留空
      concepts.push({ name: text, explanation: "" });
    }
  }
  return concepts;
}

// 解析原文摘要: 按 "---" 分隔英文原文和中文翻译
function parseAbstract(content: string): { original: string; translation: string } {
  const idx = content.indexOf("\n---\n");
  if (idx >= 0) {
    return {
      original: content.slice(0, idx).trim(),
      translation: content.slice(idx + 5).trim(),
    };
  }
  // 兜底: 没找到分隔符, 整段当作原文
  return { original: content.trim(), translation: "" };
}

// 提取钩子的纯文本 (去掉 emoji 等可能干扰)
export function extractHookText(hook: string): string {
  return hook.replace(/^[「」""'']+/, "").trim();
}

// 格式化日期: "2024-01-15" -> "2024年1月"
export function formatDate(iso: string): string {
  if (!iso) return "";
  const [y, m] = iso.split("-");
  return `${y}年${parseInt(m, 10)}月`;
}

// 类别友好名映射
const CATEGORY_NAMES: Record<string, string> = {
  "cs.AI": "人工智能",
  "cs.CL": "自然语言",
  "cs.CV": "计算机视觉",
  "cs.LG": "机器学习",
  "cs.RO": "机器人",
  "cs.SE": "软件工程",
  "cs.HC": "人机交互",
  "stat.ML": "统计ML",
  "math.OC": "数学优化",
  "q-bio.QM": "定量生物",
  "physics.gen-ph": "通用物理",
};

export function formatCategories(cats: string[]): string {
  if (!cats?.length) return "";
  return cats
    .map((c) => CATEGORY_NAMES[c] || c)
    .slice(0, 3)
    .join(" · ");
}
