/**
 * 分享封装:
 * - Android (Capacitor): 用 @capacitor/share 调系统分享面板 (微信/小红书等)
 * - Web: 优先 navigator.share, 否则复制到剪贴板
 */
import type { Paper } from "@/lib/types";
import { parseInterpretation } from "@/lib/parse";

/** 把解读拼成适合分享的纯文本 */
export function buildShareText(paper: Paper): string {
  const parsed = parseInterpretation(paper.interpretation || "");
  const parts: string[] = [];

  parts.push(`【纸读】${parsed.hook || paper.title}`);
  parts.push("");

  if (parsed.summary) {
    parts.push(`📖 论文在讲啥\n${parsed.summary}`);
    parts.push("");
  }
  if (parsed.sparks.length > 0) {
    parts.push(
      `💡 灵感\n${parsed.sparks
        .map((s, i) => `${i + 1}. ${s}`)
        .join("\n")}`
    );
    parts.push("");
  }
  if (parsed.business.whoMakes) {
    parts.push(`💰 商业洞察\n- 谁能赚钱: ${parsed.business.whoMakes}`);
    if (parsed.business.whoLoses) parts.push(`- 谁会受损: ${parsed.business.whoLoses}`);
    if (parsed.business.timing) parts.push(`- 时机判断: ${parsed.business.timing}`);
    parts.push("");
  }
  if (parsed.quote) {
    parts.push(`✨ 金句\n${parsed.quote}`);
    parts.push("");
  }

  const authors =
    paper.authors.slice(0, 3).join(", ") +
    (paper.authors.length > 3 ? " 等" : "");
  parts.push(`原标题: ${paper.title}`);
  if (authors) parts.push(`作者: ${authors}`);
  if (paper.source === "arxiv") {
    parts.push(`arXiv: https://arxiv.org/abs/${paper.arxiv_id}`);
  } else if (paper.source === "hackernews") {
    parts.push(`Hacker News: ${paper.pdf_url}`);
  } else {
    parts.push(`原文: ${paper.pdf_url}`);
  }
  parts.push("");
  parts.push("—— 来自 纸读 (把硬核论文讲给普通人听)");

  return parts.join("\n");
}

export type ShareResult = "shared" | "copied" | "cancelled";

/**
 * 分享文本. 返回 'shared' | 'copied' | 'cancelled'.
 * cancelled 表示用户关闭了分享面板, 不算错误.
 */
export async function shareText(
  text: string,
  title = "纸读解读"
): Promise<ShareResult> {
  const { Capacitor } = await import("@capacitor/core");
  if (Capacitor.isNativePlatform()) {
    try {
      const { Share } = await import("@capacitor/share");
      await Share.share({ title, text, dialogTitle: title });
      return "shared";
    } catch (e) {
      // 用户取消分享面板时某些版本会 reject
      const msg = e instanceof Error ? e.message : String(e);
      if (/cancel|dismiss/i.test(msg)) return "cancelled";
      throw e;
    }
  }
  // Web 环境
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share({ title, text });
      return "shared";
    } catch {
      return "cancelled";
    }
  }
  // 兜底: 复制到剪贴板
  await navigator.clipboard.writeText(text);
  return "copied";
}

/**
 * 分享本地文件 (数据备份用).
 * @param fileUri 文件 uri (来自 Filesystem.getUri / writeFile 返回)
 */
export async function shareFile(
  fileUri: string,
  title: string,
  text?: string
): Promise<void> {
  const { Share } = await import("@capacitor/share");
  try {
    await Share.share({ title, text, files: [fileUri], dialogTitle: title });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Android: 分享目标接收后 activityResult 常返回 RESULT_CANCELED,
    // 文件其实已成功交给目标应用, 不算错误, 不再提示"分享取消"
    if (/cancel|dismiss/i.test(msg)) return;
    throw e;
  }
}
