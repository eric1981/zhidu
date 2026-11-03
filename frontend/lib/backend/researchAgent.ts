/**
 * 受控轻量 agent:
 * 1. 抽取证据
 * 2. 生成结构化中间结论
 * 3. 生成最终 10 段解读
 * 4. 校验/修正明显幻觉
 *
 * 目标不是自治, 而是把单次 prompt 变成可审计的多步流程.
 */
import type { ChatMessage } from './prompts';
import type { Paper } from '@/lib/types';
import { buildMessages } from './prompts';
import { generateInterpretation, generateStructuredJson } from './llm';
import { truncateForLlm } from './arxiv';
import { getConfig } from './config';
import { loadTasteProfile } from './userProfile';

export interface EvidenceItem {
  claim: string;
  evidence: string;
  kind: 'method' | 'result' | 'data' | 'limitation' | 'background' | 'inference';
  confidence: 'high' | 'medium' | 'low';
}

export interface AgentDraft {
  paperType: string;
  coreProblem: string;
  methodSummary: string;
  keyResults: string[];
  limitations: string[];
  evidence: EvidenceItem[];
  angle: string;
}

export interface AgentInterpretationResult {
  interpretation: string;
  draft: AgentDraft;
}

function normalizeDraft(value: Partial<AgentDraft>): AgentDraft {
  const evidence = Array.isArray(value.evidence)
    ? value.evidence
        .filter(
          (item): item is EvidenceItem =>
            !!item &&
            typeof item === 'object' &&
            typeof item.claim === 'string' &&
            typeof item.evidence === 'string'
        )
        .map((item) => ({
          claim: item.claim,
          evidence: item.evidence,
          kind:
            item.kind === 'method' ||
            item.kind === 'result' ||
            item.kind === 'data' ||
            item.kind === 'limitation' ||
            item.kind === 'background' ||
            item.kind === 'inference'
              ? item.kind
              : 'background',
          confidence:
            item.confidence === 'high' ||
            item.confidence === 'medium' ||
            item.confidence === 'low'
              ? item.confidence
              : 'low',
        }))
    : [];
  return {
    paperType: typeof value.paperType === 'string' ? value.paperType : '实验论文',
    coreProblem:
      typeof value.coreProblem === 'string' ? value.coreProblem : '未能从正文确认',
    methodSummary:
      typeof value.methodSummary === 'string'
        ? value.methodSummary
        : '正文信息不足，无法确认方法细节',
    keyResults: Array.isArray(value.keyResults)
      ? value.keyResults.filter((item): item is string => typeof item === 'string')
      : [],
    limitations: Array.isArray(value.limitations)
      ? value.limitations.filter((item): item is string => typeof item === 'string')
      : [],
    evidence,
    angle: typeof value.angle === 'string' ? value.angle : '优先讲清证据与边界',
  };
}

function buildEvidencePrompt(paper: Paper, bodyText: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是一个论文证据抽取器。只输出 JSON，不要解释，不要写多余文本。必须严格只依据输入内容，不能补充常识。JSON 形状必须是：{"paperType":"理论论文|实验论文|工程论文|综述论文|其他","coreProblem":"string","methodSummary":"string","keyResults":["string"],"limitations":["string"],"evidence":[{"claim":"string","evidence":"string","kind":"method|result|data|limitation|background|inference","confidence":"high|medium|low"}],"angle":"string"}。没有证据就写“正文未说明”，不要猜。',
    },
    {
      role: 'user',
      content: [
        `标题: ${paper.title}`,
        `作者: ${(paper.authors || []).join(', ')}`,
        `摘要: ${paper.abstract}`,
        `正文: ${bodyText}`,
      ].join('\n\n'),
    },
  ];
}

function buildDraftPrompt(
  paper: Paper,
  bodyText: string,
  draft: AgentDraft,
  style: 'douyin' | 'tech' | 'academic',
  readerHint: string
): ChatMessage[] {
  const evidenceBlock = draft.evidence
    .map(
      (item, idx) =>
        `${idx + 1}. [${item.kind}/${item.confidence}] ${item.claim} | 证据: ${item.evidence}`
    )
    .join('\n');
  const user = [
    `论文标题: ${paper.title}`,
    `作者: ${(paper.authors || []).slice(0, 3).join(', ')}`,
    `发表时间: ${paper.published}`,
    `领域: ${(paper.categories || []).join(', ')}`,
    `论文类型: ${draft.paperType}`,
    `核心问题: ${draft.coreProblem}`,
    `方法总结: ${draft.methodSummary}`,
    `关键结果: ${draft.keyResults.join('；')}`,
    `局限: ${draft.limitations.join('；')}`,
    `解读角度: ${draft.angle}`,
    `读者提示: ${readerHint || '无'}`,
    `证据列表:\n${evidenceBlock}`,
    `原始正文片段:\n${bodyText}`,
  ].join('\n\n');
  return buildMessages(paper, bodyText, undefined, undefined, style).slice(0, 1).concat({
    role: 'user',
    content: `${user}\n\n请严格按 system 的 10 段格式输出。必须只基于上面的证据列表，不要越界。`,
  });
}

function buildVerifierPrompt(
  paper: Paper,
  interpretation: string,
  draft: AgentDraft
): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是事实校验器。检查下面解读是否与证据一致，只返回 JSON，字段为 ok:boolean, issues:string[], revisedInterpretation:string。若没有问题，revisedInterpretation 原样返回；若有问题，必须返回修正后的完整 10 段解读。只修正事实和格式，不要添加证据之外的新内容。',
    },
    {
      role: 'user',
      content: [
        `论文标题: ${paper.title}`,
        `证据: ${JSON.stringify(draft.evidence)}`,
        `解读全文:\n${interpretation}`,
      ].join('\n\n'),
    },
  ];
}

export async function runResearchAgent(
  paper: Paper,
  fullText: string
): Promise<AgentInterpretationResult> {
  const cfg = await getConfig();
  const taste = await loadTasteProfile();
  const body = truncateForLlm(fullText, paper.abstract);
  const readerHint = [
    cfg.readerProfile ? `身份: ${cfg.readerProfile}` : '',
    cfg.readerInterests ? `关注: ${cfg.readerInterests}` : '',
    taste.preferredSearchTerms.length > 0
      ? `最近搜索: ${taste.preferredSearchTerms.slice(0, 4).join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const evidenceValue = await generateStructuredJson<Partial<AgentDraft>>(
    buildEvidencePrompt(paper, body),
    cfg.deepseekApiKey,
    cfg.deepseekModel,
    { temperature: 0.1, maxTokens: 5000 }
  );
  const evidenceRaw = normalizeDraft(evidenceValue);

  const draftMessages = buildDraftPrompt(
    paper,
    body,
    evidenceRaw,
    cfg.interpretationStyle,
    readerHint
  );
  const interpretation = await generateInterpretation(
    draftMessages,
    cfg.deepseekApiKey,
    cfg.deepseekModel
  );

  const verified = await generateStructuredJson<{
    ok: boolean;
    issues: string[];
    revisedInterpretation: string;
  }>(
    buildVerifierPrompt(paper, interpretation, evidenceRaw),
    cfg.deepseekApiKey,
    cfg.deepseekModel,
    { temperature: 0.05, maxTokens: 9000 }
  );

  return {
    interpretation:
      typeof verified.revisedInterpretation === 'string' &&
      verified.revisedInterpretation.trim()
        ? verified.revisedInterpretation.trim()
        : interpretation,
    draft: evidenceRaw,
  };
}
