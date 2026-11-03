export type PaperStatus = "pending" | "processing" | "done" | "failed";

/** 内容来源: arxiv 论文 / Hacker News 热帖 / GitHub 热门项目 */
export type PaperSource = "arxiv" | "hackernews" | "github";

export interface Paper {
  arxiv_id: string;
  source: PaperSource;
  title: string;
  authors: string[];
  abstract: string;
  categories: string[];
  published: string;
  pdf_url: string;
  interpretation: string | null;
  status: PaperStatus;
  error?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PapersResponse {
  items: Paper[];
  total: number;
  limit: number;
  offset: number;
}

// 解读内容结构化解析后的类型
export interface KeyConcept {
  name: string;
  explanation: string;
}

export interface ParsedInterpretation {
  hook: string;
  summary: string;
  authorBackground: string;
  keyConcepts: KeyConcept[];
  sparks: string[];
  business: {
    whoMakes?: string;
    whoLoses?: string;
    timing?: string;
  };
  commercialization: string[];
  misconceptions: string[];
  quote: string;
  abstractOriginal: string;
  abstractTranslation: string;
}

// 原始解析前的字段 (用于 fallback 显示)
export const EMPTY_PARSED: ParsedInterpretation = {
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
