import type { AiModelMode, AiSource, AiToolCallSummary } from "../types/ai";

export const AI_MAX_MESSAGE_CHARS = 4000;
export const AI_MAX_PAYLOAD_BYTES = 8 * 1024;
const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export const TOOL_LABELS: Record<string, string> = {
  get_daily_summary: "每日健康汇总",
  get_sleep_data: "睡眠数据",
  get_heart_rate: "心率 / HRV / 血氧",
  get_workout_history: "运动历史与明细",
  get_cycling_stats: "骑行统计",
  get_nutrition: "饮食与营养平衡",
  compare_periods: "双周期历史对比",
  get_health_trends: "健康趋势分析",
};

export const SOURCE_LABELS: Record<AiSource, string> = {
  daily_history: "历史汇总",
  manual: "手动补录",
  adb: "手环同步 (ADB)",
  huawei: "华为健康",
  strava: "Strava",
};

export const MODEL_MODE_LABELS: Record<AiModelMode, string> = {
  auto: "自动路由",
  standard: "标准模型",
  complex: "深度模型",
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

export function sourceLabel(source: AiSource): string {
  return SOURCE_LABELS[source] ?? source;
}

export function isValidConversationId(id: string | undefined): id is string {
  return typeof id === "string" && UUID_RE.test(id);
}

/**
 * Formats an integer/count metric while strictly distinguishing `null` (missing) from `0`.
 */
export function formatNullableCount(value: number | null | undefined, suffix = ""): { text: string; isNull: boolean } {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { text: "未知", isNull: true };
  }
  return { text: `${value.toLocaleString("zh-CN")}${suffix}`, isNull: false };
}

/**
 * Formats estimated USD cost while strictly distinguishing `null` (unpriced/unknown) from `0` ($0.0000).
 */
export function formatEstimatedUsd(value: number | null | undefined): { text: string; isNull: boolean } {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { text: "暂无估算", isNull: true };
  }
  if (value === 0) {
    return { text: "$0.0000", isNull: false };
  }
  if (value > 0 && value < 0.0001) {
    return { text: "<$0.0001", isNull: false };
  }
  if (value < 0.01) {
    return { text: `$${value.toFixed(4)}`, isNull: false };
  }
  return { text: `$${value.toFixed(3)}`, isNull: false };
}

/**
 * Formats a coverage rate in [0, 1] cleanly.
 */
export function formatCoveragePercent(rate: number | null | undefined): { text: string; isNull: boolean } {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return { text: "未知", isNull: true };
  }
  const pct = Math.max(0, Math.min(100, rate * 100));
  const rounded = pct === 0 || pct === 100 ? pct.toFixed(0) : pct.toFixed(1);
  return { text: `${rounded}%`, isNull: false };
}

export function formatDateRange(range: { start: string; end: string }): string {
  if (range.start === range.end) return range.start;
  return `${range.start} 至 ${range.end}`;
}

export function utf8ByteLength(input: string): number {
  return new TextEncoder().encode(input).length;
}

export function validateChatPayload(
  rawMessage: string,
  model: AiModelMode,
  conversationId?: string,
): { ok: true; body: string } | { ok: false; reason: string } {
  if (!rawMessage.trim()) {
    return { ok: false, reason: "请输入健康分析问题。" };
  }
  if (rawMessage.length > AI_MAX_MESSAGE_CHARS) {
    return { ok: false, reason: `输入内容不能超过 ${AI_MAX_MESSAGE_CHARS.toLocaleString("zh-CN")} 个字符。` };
  }
  const payload: Record<string, string> = {
    message: rawMessage,
    model,
  };
  if (isValidConversationId(conversationId)) {
    payload.conversationId = conversationId;
  }
  const body = JSON.stringify(payload);
  const bytes = utf8ByteLength(body);
  if (bytes > AI_MAX_PAYLOAD_BYTES) {
    return {
      ok: false,
      reason: `请求体积为 ${(bytes / 1024).toFixed(1)} KiB，已超过 8 KiB 上限，请适当精简提问内容。`,
    };
  }
  return { ok: true, body };
}

export function summarizeToolEvidence(toolCalls: AiToolCallSummary[]) {
  let successCount = 0;
  let failureCount = 0;
  let emptyDataCount = 0;
  let partialMissingCount = 0;

  for (const call of toolCalls) {
    if (!call.success) {
      failureCount++;
      continue;
    }
    successCount++;
    if (call.metadata.sampleCount === 0) {
      emptyDataCount++;
    } else if (call.metadata.missingCount > 0) {
      partialMissingCount++;
    }
  }

  return {
    total: toolCalls.length,
    successCount,
    failureCount,
    emptyDataCount,
    partialMissingCount,
  };
}
