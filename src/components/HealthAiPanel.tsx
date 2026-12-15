import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  Database,
  Maximize2,
  Minimize2,
  MessageSquarePlus,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Square,
  X,
  XCircle,
} from "lucide-react";
import type {
  AiChatMessage,
  AiErrorInfo,
  AiHealthResponse,
  AiModelMode,
  AiToolCallSummary,
  AiUsageSummary,
} from "../types/ai";
import { AiApiError, fetchAiUsage, sendAiChat } from "../utils/aiApi";
import {
  AI_MAX_MESSAGE_CHARS,
  AI_MAX_PAYLOAD_BYTES,
  MODEL_MODE_LABELS,
  formatCoveragePercent,
  formatDateRange,
  formatEstimatedUsd,
  formatNullableCount,
  sourceLabel,
  summarizeToolEvidence,
  toolLabel,
  utf8ByteLength,
} from "../utils/aiFormat";
import SafeMarkdown from "./SafeMarkdown";

export interface HealthAiStatusState {
  loading: boolean;
  health: AiHealthResponse | null;
  error: AiErrorInfo | null;
}

interface HealthAiPanelProps {
  open: boolean;
  onClose: () => void;
  isStaticMode: boolean;
  status: HealthAiStatusState;
  onRefreshStatus: () => void;
  dateContext?: { start: string; end: string };
}

const QUICK_PROMPTS = [
  {
    title: "近 7 天核心汇总",
    subtitle: "核查指标与数据完整度",
    prompt: "请总结我最近 7 天的核心健康指标、数据覆盖率和缺失情况，并给出简明建议。",
  },
  {
    title: "睡眠与静息心率",
    subtitle: "14 天恢复质量分析",
    prompt: "帮我分析最近 14 天的睡眠时长、深睡与效率变化，并结合静息心率和睡眠 HRV 评估恢复状态。",
  },
  {
    title: "双周期运动对比",
    subtitle: "最近 30 天 vs 前 30 天",
    prompt: "对比最近 30 天和之前 30 天的步数与运动时长变化，列出绝对差值、变化百分比和各自覆盖率。",
  },
  {
    title: "骑行与运动去重汇总",
    subtitle: "近 90 天训练负荷",
    prompt: "汇总我近 90 天的运动与骑行记录，说明主要运动类型、里程及是否存在疑似重复或空缺时段。",
  },
];

const MODEL_MODES: { value: AiModelMode; label: string; hint: string }[] = [
  { value: "auto", label: "自动", hint: "按跨度与复杂度自动路由" },
  { value: "standard", label: "标准", hint: "快速日常查询" },
  { value: "complex", label: "深度", hint: "长期趋势与多领域综合分析" },
];

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function makeMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `m-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function ToolEvidenceList({ toolCalls }: { toolCalls: AiToolCallSummary[] }) {
  const [expanded, setExpanded] = useState(() =>
    toolCalls.some((c) => !c.success || c.metadata.sampleCount === 0 || c.metadata.missingCount > 0),
  );
  const [openMetaIds, setOpenMetaIds] = useState<Record<string, boolean>>({});
  const summary = summarizeToolEvidence(toolCalls);

  if (toolCalls.length === 0) {
    return (
      <div className="ai-evidence ai-evidence-empty">
        <div className="ai-evidence-head">
          <span className="ai-evidence-title">
            <Database />
            本次回答未调用本地数据工具
          </span>
          <span className="ai-pill ai-pill-muted">仅基于上下文回答</span>
        </div>
      </div>
    );
  }

  return (
    <div className="ai-evidence">
      <button
        type="button"
        className="ai-evidence-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="ai-evidence-title">
          <Database />
          数据核验摘要 · {summary.total} 次工具查询
        </span>
        <span className="ai-evidence-badges">
          {summary.emptyDataCount > 0 && <span className="ai-pill ai-pill-warn">含空数据区间</span>}
          {summary.partialMissingCount > 0 && <span className="ai-pill ai-pill-muted">含缺失记录</span>}
          {summary.failureCount > 0 && <span className="ai-pill ai-pill-danger">{summary.failureCount} 项失败</span>}
          {summary.emptyDataCount === 0 && summary.partialMissingCount === 0 && summary.failureCount === 0 && (
            <span className="ai-pill ai-pill-good">数据完整</span>
          )}
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </span>
      </button>

      {expanded && (
        <div className="ai-evidence-list">
          {toolCalls.map((call) => {
            if (!call.success) {
              return (
                <div key={call.id} className="ai-tool-card ai-tool-card-fail">
                  <div className="ai-tool-row">
                    <span className="ai-tool-name">
                      <XCircle />
                      <strong>{toolLabel(call.name)}</strong>
                      <code>{call.name}</code>
                    </span>
                    <span className="ai-pill ai-pill-danger">查询失败: {call.error}</span>
                  </div>
                </div>
              );
            }

            const { sampleCount, missingCount, coverageRate, source, method, schemaVersion } = call.metadata;
            const cov = formatCoveragePercent(coverageRate);
            const covWidth = Math.max(0, Math.min(100, coverageRate * 100));
            const isEmpty = sampleCount === 0;
            const hasMissing = missingCount > 0;
            const showMeta = Boolean(openMetaIds[call.id]);

            return (
              <div key={call.id} className={`ai-tool-card ${isEmpty ? "ai-tool-card-warn" : ""}`}>
                <div className="ai-tool-row">
                  <span className="ai-tool-name">
                    {isEmpty ? <AlertTriangle className="ai-ic-warn" /> : <CheckCircle2 className="ai-ic-good" />}
                    <strong>{toolLabel(call.name)}</strong>
                    <code>{call.name}</code>
                  </span>
                  <span className="ai-tool-range">{formatDateRange(call.dateRange)}</span>
                </div>

                <div className="ai-tool-metrics">
                  <span>
                    有效样本 <b>{sampleCount}</b>
                  </span>
                  <span>
                    缺失 <b>{missingCount}</b>
                  </span>
                  <span className="ai-tool-cov">
                    覆盖率 <b>{cov.text}</b>
                    <span className="ai-cov-bar" aria-hidden="true">
                      <i style={{ width: `${covWidth}%` }} />
                    </span>
                  </span>
                  {isEmpty && <span className="ai-pill ai-pill-warn">区间内 0 样本（空数据）</span>}
                  {!isEmpty && hasMissing && <span className="ai-pill ai-pill-muted">缺失 {missingCount} 项</span>}
                  <button
                    type="button"
                    className="ai-meta-btn"
                    onClick={() => setOpenMetaIds((prev) => ({ ...prev, [call.id]: !prev[call.id] }))}
                  >
                    {showMeta ? "收起口径" : "来源与口径"}
                  </button>
                </div>

                {showMeta && (
                  <div className="ai-tool-meta-detail">
                    <span>
                      数据来源：
                      {source.length > 0 ? source.map(sourceLabel).join("、") : "无记录来源"}
                    </span>
                    <span>统计口径：{method}</span>
                    <span>
                      Schema：{schemaVersion} · Call ID：<code>{call.id}</code>
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function UsageStrip({ usage }: { usage: AiUsageSummary }) {
  const total = formatNullableCount(usage.totalTokens);
  const prompt = formatNullableCount(usage.promptTokens);
  const completion = formatNullableCount(usage.completionTokens);
  const cacheHit = formatNullableCount(usage.cacheHitTokens);
  const cost = formatEstimatedUsd(usage.estimatedUsd);
  const hasGap = usage.unknownUsageAttempts > 0 || usage.unpricedAttempts > 0;

  return (
    <div className="ai-usage-strip">
      <span title={`输入 ${prompt.text} · 输出 ${completion.text} · 缓存命中 ${cacheHit.text}`}>
        Token:{" "}
        <b className={total.isNull ? "ai-null-val" : ""}>{total.text}</b>
        {!prompt.isNull && !completion.isNull && (
          <small>
            （入 {prompt.text} / 出 {completion.text}
            {!cacheHit.isNull ? ` / 缓存 ${cacheHit.text}` : ""}）
          </small>
        )}
      </span>
      <span>
        估算费用: <b className={cost.isNull ? "ai-null-val" : ""}>{cost.text}</b>
        {usage.pricingVersion && <small> · {usage.pricingVersion}</small>}
      </span>
      <span>
        调用 <b>{usage.attempts}</b> 次
      </span>
      {hasGap && (
        <span className="ai-usage-warn">
          {usage.unknownUsageAttempts > 0 ? `${usage.unknownUsageAttempts} 次用量未知` : ""}
          {usage.unknownUsageAttempts > 0 && usage.unpricedAttempts > 0 ? " · " : ""}
          {usage.unpricedAttempts > 0 ? `${usage.unpricedAttempts} 次未计价` : ""}
        </span>
      )}
    </div>
  );
}

export default function HealthAiPanel({
  open,
  onClose,
  isStaticMode,
  status,
  onRefreshStatus,
  dateContext,
}: HealthAiPanelProps) {
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [modelMode, setModelMode] = useState<AiModelMode>("auto");
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [expandedWidth, setExpandedWidth] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showCumulative, setShowCumulative] = useState(false);
  const [cumulativeUsage, setCumulativeUsage] = useState<AiUsageSummary | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isServiceReady = !isStaticMode && Boolean(status.health?.configured);

  async function refreshCumulativeUsage() {
    if (isStaticMode) return;
    setUsageLoading(true);
    setUsageError(null);
    try {
      const res = await fetchAiUsage();
      setCumulativeUsage(res.usage);
    } catch (e) {
      setUsageError(e instanceof AiApiError ? e.info.message : "无法获取累计用量");
    } finally {
      setUsageLoading(false);
    }
  }

  useEffect(() => {
    if (!open || isStaticMode) return;
    if (status.health) {
      void refreshCumulativeUsage();
    }
  }, [open, isStaticMode, status.health]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!pending) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [pending]);

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, pending, open]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input, open]);

  function startNewConversation() {
    if (pending) return;
    setMessages([]);
    setConversationId(undefined);
    setInput("");
    textareaRef.current?.focus();
  }

  async function submitMessage(
    rawText: string,
    modeOverride?: AiModelMode,
    options?: { forceNewConversation?: boolean },
  ) {
    const trimmed = rawText.trim();
    if (!trimmed || pending || !isServiceReady) return;

    const chosenMode = modeOverride ?? modelMode;
    const activeConversationId = options?.forceNewConversation ? undefined : conversationId;

    if (options?.forceNewConversation) {
      setConversationId(undefined);
    }

    const userMsg: AiChatMessage = {
      id: makeMessageId(),
      role: "user",
      content: trimmed,
      createdAt: Date.now(),
      requestedMode: chosenMode,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setPending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await sendAiChat(
        {
          message: trimmed,
          model: chosenMode,
          conversationId: activeConversationId,
        },
        controller.signal,
      );
      setConversationId(response.conversationId);
      const assistantMsg: AiChatMessage = {
        id: makeMessageId(),
        role: "assistant",
        content: response.answer,
        createdAt: Date.now(),
        requestedMode: chosenMode,
        model: response.model,
        toolCalls: response.toolCalls,
        usage: response.usage,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      void refreshCumulativeUsage();
    } catch (err) {
      const info: AiErrorInfo =
        err instanceof AiApiError
          ? err.info
          : {
              status: 0,
              code: "unknown",
              kind: "unknown",
              title: "请求失败",
              message: String(err),
              recoverable: true,
              retryable: true,
            };

      if (info.kind === "missing_key" || info.kind === "invalid_model_config" || info.kind === "service_unreachable") {
        onRefreshStatus();
      }

      const errorMsg: AiChatMessage = {
        id: makeMessageId(),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        requestedMode: chosenMode,
        error: info,
        failedPrompt: trimmed,
        failedMode: chosenMode,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      abortRef.current = null;
      setPending(false);
    }
  }

  function cancelPending() {
    abortRef.current?.abort();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitMessage(input);
    }
  }

  async function copyAnswer(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  }

  if (!open) return null;

  const estimatedBytes = utf8ByteLength(
    JSON.stringify({
      message: input,
      model: modelMode,
      ...(conversationId ? { conversationId } : {}),
    }),
  );
  const overCharLimit = input.length > AI_MAX_MESSAGE_CHARS;
  const overByteLimit = estimatedBytes > AI_MAX_PAYLOAD_BYTES;
  const canSend = isServiceReady && !pending && Boolean(input.trim()) && !overCharLimit && !overByteLimit;

  const statusBadge = isStaticMode
    ? { tone: "muted", label: "静态快照模式" }
    : status.loading && !status.health
      ? { tone: "muted", label: "检测中…" }
      : status.health?.providerStatus === "ready"
        ? { tone: "good", label: "服务就绪" }
        : status.health?.providerStatus === "missing_key"
          ? { tone: "warn", label: "未配置密钥" }
          : status.health?.providerStatus === "invalid_model_config"
            ? { tone: "danger", label: "模型配置无效" }
            : { tone: "danger", label: "服务未启动" };

  const cumCost = formatEstimatedUsd(cumulativeUsage?.estimatedUsd);
  const cumTotalTokens = formatNullableCount(cumulativeUsage?.totalTokens);
  const cumPromptTokens = formatNullableCount(cumulativeUsage?.promptTokens);
  const cumCompletionTokens = formatNullableCount(cumulativeUsage?.completionTokens);
  const cumCacheHit = formatNullableCount(cumulativeUsage?.cacheHitTokens);

  const activeModelHint = status.health
    ? modelMode === "standard"
      ? status.health.models.standard
      : modelMode === "complex"
        ? status.health.models.complex
        : `${status.health.models.standard} / ${status.health.models.complex}`
    : MODEL_MODE_LABELS[modelMode];

  return (
    <div className="ai-overlay" role="presentation">
      <button
        type="button"
        className="ai-backdrop"
        aria-label="关闭 Health AI 面板"
        onClick={onClose}
      />
      <section
        className={`ai-drawer ${expandedWidth ? "ai-drawer-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Health AI 健康分析助手"
      >
        <header className="ai-header">
          <div className="ai-header-brand">
            <span className="ai-brand-icon" aria-hidden="true">
              <Sparkles />
            </span>
            <div className="ai-brand-copy">
              <div className="ai-title-row">
                <h2>Health AI 助手</h2>
                <span className={`ai-status-pill ai-status-${statusBadge.tone}`}>
                  <i />
                  {statusBadge.label}
                </span>
              </div>
              <small>只读健康库 · 8 项可核验工具</small>
            </div>
          </div>

          <div className="ai-header-actions">
            {!isStaticMode && (
              <button
                type="button"
                className={`ai-icon-pill ${showCumulative ? "on" : ""}`}
                aria-expanded={showCumulative}
                title="查看累计 API 用量与估算费用"
                onClick={() => {
                  const next = !showCumulative;
                  setShowCumulative(next);
                  if (next) void refreshCumulativeUsage();
                }}
              >
                <Coins />
                <span>{cumulativeUsage ? cumCost.text : "累计用量"}</span>
              </button>
            )}
            <button
              type="button"
              className="ai-icon-btn"
              title="开启新对话"
              aria-label="开启新对话"
              disabled={pending || (messages.length === 0 && !conversationId)}
              onClick={startNewConversation}
            >
              <MessageSquarePlus />
            </button>
            <button
              type="button"
              className="ai-icon-btn ai-desktop-only"
              title={expandedWidth ? "还原宽度" : "加宽阅读"}
              aria-label={expandedWidth ? "还原宽度" : "加宽阅读"}
              onClick={() => setExpandedWidth((v) => !v)}
            >
              {expandedWidth ? <Minimize2 /> : <Maximize2 />}
            </button>
            <button type="button" className="ai-icon-btn" aria-label="关闭" onClick={onClose}>
              <X />
            </button>
          </div>
        </header>

        {showCumulative && !isStaticMode && (
          <div className="ai-cum-usage" role="region" aria-label="累计用量账本">
            <div className="ai-cum-head">
              <strong>本机累计用量账本（ai-usage.sqlite）</strong>
              <button
                type="button"
                className="ai-mini-btn"
                disabled={usageLoading}
                onClick={() => void refreshCumulativeUsage()}
              >
                <RefreshCw className={usageLoading ? "spin" : ""} />
                刷新
              </button>
            </div>
            {usageError ? (
              <p className="ai-cum-error">{usageError}</p>
            ) : cumulativeUsage ? (
              <div className="ai-cum-grid">
                <div>
                  <span>累计调用</span>
                  <b>{cumulativeUsage.attempts} 次</b>
                </div>
                <div>
                  <span>总 Token</span>
                  <b className={cumTotalTokens.isNull ? "ai-null-val" : ""}>{cumTotalTokens.text}</b>
                </div>
                <div>
                  <span>输入 / 输出</span>
                  <b>
                    <span className={cumPromptTokens.isNull ? "ai-null-val" : ""}>{cumPromptTokens.text}</span>
                    {" / "}
                    <span className={cumCompletionTokens.isNull ? "ai-null-val" : ""}>{cumCompletionTokens.text}</span>
                  </b>
                </div>
                <div>
                  <span>缓存命中</span>
                  <b className={cumCacheHit.isNull ? "ai-null-val" : ""}>{cumCacheHit.text}</b>
                </div>
                <div>
                  <span>估算总费用 (USD)</span>
                  <b className={cumCost.isNull ? "ai-null-val" : ""}>{cumCost.text}</b>
                </div>
                <div>
                  <span>费率版本</span>
                  <b className={!cumulativeUsage.pricingVersion ? "ai-null-val" : ""}>
                    {cumulativeUsage.pricingVersion ?? "未知"}
                  </b>
                </div>
              </div>
            ) : (
              <p className="ai-cum-muted">正在读取累计用量…</p>
            )}
            {cumulativeUsage && (cumulativeUsage.unknownUsageAttempts > 0 || cumulativeUsage.unpricedAttempts > 0) && (
              <small className="ai-cum-note">
                含 {cumulativeUsage.unknownUsageAttempts} 次未知用量、{cumulativeUsage.unpricedAttempts} 次未计价尝试；费用仅供参考。
              </small>
            )}
          </div>
        )}

        {conversationId && !isStaticMode && (
          <div className="ai-session-bar">
            <span>
              续聊会话 <code>{conversationId.slice(0, 8)}</code> · 保留最近 4 轮 · 空闲 30 分钟过期
            </span>
            <button type="button" className="ai-mini-btn" disabled={pending} onClick={startNewConversation}>
              新对话
            </button>
          </div>
        )}

        {!isServiceReady && (
          <div
            className={`ai-state-banner ${
              isStaticMode
                ? "ai-state-muted"
                : status.health?.providerStatus === "missing_key"
                  ? "ai-state-warn"
                  : "ai-state-danger"
            }`}
            role="status"
          >
            <div className="ai-state-content">
              <div className="ai-state-title">
                {isStaticMode ? <Database /> : <AlertCircle />}
                <strong>
                  {isStaticMode
                    ? "当前为 GitHub Pages 静态快照模式"
                    : status.health?.providerStatus === "missing_key"
                      ? "尚未配置 DeepSeek API 密钥"
                      : status.health?.providerStatus === "invalid_model_config"
                        ? "服务端模型配置无效"
                        : "本地 Health AI 服务未连接"}
                </strong>
              </div>
              <p>
                {isStaticMode
                  ? "静态快照模式仅用于浏览既有健康看板，不包含后端 AI 运行时。如需使用 Health AI 问答，请在本地启动工作台与 AI 服务。"
                  : status.health?.configurationHint
                    ? status.health.configurationHint
                    : status.error?.message || "请确认本机已运行 npm run dev:ai（监听 127.0.0.1:3002）。"}
              </p>
              {!isStaticMode && (
                <div className="ai-state-hint">
                  <code>npm.cmd run dev:ai</code>
                  {status.health?.providerStatus === "missing_key" && (
                    <span>并在项目根目录 .env.ai.local 中填写 DEEPSEEK_API_KEY 后重启服务</span>
                  )}
                </div>
              )}
            </div>
            {!isStaticMode && (
              <button
                type="button"
                className="ai-mini-btn"
                disabled={status.loading}
                onClick={onRefreshStatus}
              >
                <RefreshCw className={status.loading ? "spin" : ""} />
                重新检测
              </button>
            )}
          </div>
        )}

        <div className="ai-messages" role="log" aria-live="polite" aria-relevant="additions">
          {messages.length === 0 ? (
            <div className="ai-welcome">
              <div className="ai-welcome-hero">
                <h3>向本地健康库直接提问</h3>
                <p>
                  基于只读 SQLite 健康数据与 8 个结构化查询工具进行核验分析，保留真实零值并明确标出缺失区间。
                  {dateContext ? ` 当前看板区间：${dateContext.start} 至 ${dateContext.end}。` : ""}
                </p>
              </div>
              <div className="ai-prompt-grid">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    className="ai-prompt-card"
                    disabled={!isServiceReady || pending}
                    onClick={() => void submitMessage(item.prompt)}
                  >
                    <strong>{item.title}</strong>
                    <span>{item.subtitle}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <article key={msg.id} className="ai-msg ai-msg-user">
                    <div className="ai-msg-meta">
                      <span>{msg.requestedMode ? MODEL_MODE_LABELS[msg.requestedMode] : ""}</span>
                      <time>{formatTime(msg.createdAt)}</time>
                    </div>
                    <div className="ai-bubble-user">{msg.content}</div>
                  </article>
                );
              }

              if (msg.error) {
                const err = msg.error;
                return (
                  <article key={msg.id} className="ai-msg ai-msg-assistant">
                    <div className="ai-error-card" role="alert">
                      <div className="ai-error-head">
                        <span className="ai-error-title">
                          <AlertCircle />
                          <strong>{err.title}</strong>
                        </span>
                        <span className="ai-pill ai-pill-danger">
                          {err.status > 0 ? `HTTP ${err.status} · ` : ""}
                          {err.code}
                        </span>
                      </div>
                      <p className="ai-error-desc">{err.message}</p>
                      <div className="ai-error-actions">
                        {err.needsNewConversation && (
                          <>
                            {msg.failedPrompt && isServiceReady && (
                              <button
                                type="button"
                                className="primary"
                                disabled={pending}
                                onClick={() =>
                                  void submitMessage(msg.failedPrompt!, msg.failedMode, {
                                    forceNewConversation: true,
                                  })
                                }
                              >
                                <MessageSquarePlus />
                                开启新对话并重发
                              </button>
                            )}
                            <button type="button" disabled={pending} onClick={startNewConversation}>
                              仅开启新对话
                            </button>
                          </>
                        )}
                        {!err.needsNewConversation && err.retryable && msg.failedPrompt && isServiceReady && (
                          <button
                            type="button"
                            className="primary"
                            disabled={pending}
                            onClick={() => void submitMessage(msg.failedPrompt!, msg.failedMode)}
                          >
                            <RefreshCw />
                            重试此问题
                          </button>
                        )}
                        {(err.kind === "missing_key" ||
                          err.kind === "invalid_model_config" ||
                          err.kind === "service_unreachable") && (
                          <button type="button" disabled={status.loading} onClick={onRefreshStatus}>
                            <RefreshCw className={status.loading ? "spin" : ""} />
                            重新检测服务状态
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              }

              return (
                <article key={msg.id} className="ai-msg ai-msg-assistant">
                  <div className="ai-card-assistant">
                    <div className="ai-card-top">
                      <div className="ai-model-badges">
                        <span className="ai-pill ai-pill-brand">{msg.model ?? "deepseek"}</span>
                        {msg.requestedMode && (
                          <span className="ai-pill ai-pill-muted">模式: {MODEL_MODE_LABELS[msg.requestedMode]}</span>
                        )}
                      </div>
                      <div className="ai-card-tools">
                        <time>{formatTime(msg.createdAt)}</time>
                        <button
                          type="button"
                          className="ai-copy-btn"
                          title="复制回答内容"
                          onClick={() => void copyAnswer(msg.id, msg.content)}
                        >
                          {copiedId === msg.id ? <Check /> : <Copy />}
                          <span>{copiedId === msg.id ? "已复制" : "复制"}</span>
                        </button>
                      </div>
                    </div>

                    <SafeMarkdown content={msg.content} />

                    {msg.toolCalls && <ToolEvidenceList toolCalls={msg.toolCalls} />}
                    {msg.usage && <UsageStrip usage={msg.usage} />}
                  </div>
                </article>
              );
            })
          )}

          {pending && (
            <div className="ai-pending-card" role="status" aria-live="polite">
              <div className="ai-pending-row">
                <span className="ai-pending-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <div className="ai-pending-copy">
                  <strong>
                    {elapsedSec < 8
                      ? "正在查询只读健康库并生成分析…"
                      : "正在执行多轮工具核验或等待模型回复，请稍候…"}
                  </strong>
                  <small>已等待 {elapsedSec} 秒 · 非流式完整返回，自动校验工具数据</small>
                </div>
                <button type="button" className="ai-mini-btn" onClick={cancelPending}>
                  <Square />
                  取消等待
                </button>
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        <footer className="ai-composer">
          <div className="ai-composer-top">
            <div className="ai-mode-group" role="group" aria-label="模型路由模式">
              {MODEL_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  title={m.hint}
                  aria-pressed={modelMode === m.value}
                  className={modelMode === m.value ? "on" : ""}
                  disabled={pending}
                  onClick={() => setModelMode(m.value)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="ai-model-hint" title="当前路由对应的服务端模型">
              {activeModelHint}
            </span>
          </div>

          <div className={`ai-input-wrap ${overCharLimit || overByteLimit ? "ai-input-invalid" : ""}`}>
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              disabled={!isServiceReady || pending}
              placeholder={
                isStaticMode
                  ? "静态快照模式不可对话，请在本地启动 AI 服务"
                  : isServiceReady
                    ? "输入健康分析问题，Enter 发送，Shift+Enter 换行…"
                    : "AI 服务未就绪，请先按上方提示完成配置或启动服务"
              }
              aria-label="输入健康分析问题"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <button
              type="button"
              className="primary ai-send-btn"
              disabled={!canSend}
              aria-label="发送问题"
              onClick={() => void submitMessage(input)}
            >
              <SendHorizontal />
              <span>发送</span>
            </button>
          </div>

          <div className="ai-composer-foot">
            <small>
              {overCharLimit ? (
                <span className="ai-foot-err">
                  字数已超限：{input.length.toLocaleString("zh-CN")} / {AI_MAX_MESSAGE_CHARS.toLocaleString("zh-CN")}
                </span>
              ) : overByteLimit ? (
                <span className="ai-foot-err">
                  请求体已超过 8 KiB 上限（当前 {(estimatedBytes / 1024).toFixed(1)} KiB），请精简内容
                </span>
              ) : input.length > 2400 ? (
                <span>
                  {input.length.toLocaleString("zh-CN")} / {AI_MAX_MESSAGE_CHARS.toLocaleString("zh-CN")} 字 ·{" "}
                  {(estimatedBytes / 1024).toFixed(1)} / 8.0 KiB
                </span>
              ) : (
                "AI 回答基于本地只读健康数据生成，请以工具核验摘要为准，不替代医疗诊断。"
              )}
            </small>
          </div>
        </footer>
      </section>
    </div>
  );
}
