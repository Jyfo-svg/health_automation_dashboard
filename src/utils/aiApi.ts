import type {
  AiChatResponse,
  AiErrorInfo,
  AiHealthResponse,
  AiModelMode,
  AiUsageResponse,
} from "../types/ai";
import { validateChatPayload } from "./aiFormat";

const CHAT_TIMEOUT_MS = 150_000;
const STATUS_TIMEOUT_MS = 8_000;

export class AiApiError extends Error {
  readonly info: AiErrorInfo;
  constructor(info: AiErrorInfo) {
    super(info.message);
    this.name = "AiApiError";
    this.info = info;
  }
}

async function readJsonSafely(res: Response): Promise<Record<string, unknown> | null> {
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.toLowerCase().includes("application/json")) return null;
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON body and fall back to status-based error mapping.
  }
  return null;
}

export function mapHttpError(status: number, body: Record<string, unknown> | null): AiErrorInfo {
  const code = typeof body?.error === "string" ? body.error : `http_${status}`;
  const serverMessage = typeof body?.message === "string" && body.message.trim() ? body.message.trim() : "";

  if (status === 404 || code === "conversation_expired") {
    return {
      status,
      code: "conversation_expired",
      kind: "conversation_expired",
      title: "会话已过期",
      message: serverMessage || "当前内存会话已过期或 AI 服务已重启（空闲 30 分钟后失效），请开启新对话继续提问。",
      recoverable: true,
      needsNewConversation: true,
      retryable: false,
    };
  }

  if (status === 409 || code === "conversation_busy") {
    return {
      status,
      code: "conversation_busy",
      kind: "conversation_busy",
      title: "会话处理中",
      message: serverMessage || "当前会话正在处理上一条分析请求，请等待完成后再发送。",
      recoverable: true,
      retryable: true,
    };
  }

  if (status === 402 || code === "insufficient_balance") {
    return {
      status,
      code: "insufficient_balance",
      kind: "insufficient_balance",
      title: "模型额度不足",
      message: serverMessage || "DeepSeek 账户余额不足，请检查账户额度后再试。",
      recoverable: true,
      retryable: false,
    };
  }

  if (status === 403 || code === "local_only") {
    return {
      status,
      code: "local_only",
      kind: "local_only",
      title: "访问被本地守卫拒绝",
      message: serverMessage || "AI 服务仅接受来自本机同源开发页面的请求，请通过本地开发地址访问。",
      recoverable: false,
      retryable: false,
    };
  }

  if (status === 413) {
    return {
      status,
      code: "payload_too_large",
      kind: "payload_too_large",
      title: "请求内容过大",
      message: serverMessage || "请求体超过 8 KiB 上限，请缩短问题后重新发送。",
      recoverable: true,
      retryable: false,
    };
  }

  if (status === 415 || code === "json_required") {
    return {
      status,
      code: "json_required",
      kind: "json_required",
      title: "请求格式错误",
      message: serverMessage || "AI 接口仅接受 application/json 请求体。",
      recoverable: true,
      retryable: false,
    };
  }

  if (status === 429) {
    if (code === "conversation_limit") {
      return {
        status,
        code,
        kind: "conversation_limit",
        title: "并发会话已满",
        message: serverMessage || "本机 AI 服务当前并发会话已达上限（64 个），请稍后再试。",
        recoverable: true,
        retryable: true,
      };
    }
    if (code === "rate_limit") {
      return {
        status,
        code,
        kind: "rate_limit",
        title: "本机请求过于频繁",
        message: serverMessage || "已触发本机每分钟请求频率保护，请稍等片刻后重试。",
        recoverable: true,
        retryable: true,
      };
    }
    return {
      status,
      code: "rate_limited",
      kind: "rate_limited",
      title: "上游触发限流",
      message: serverMessage || "DeepSeek 上游触发限流，请稍后重试。",
      recoverable: true,
      retryable: true,
    };
  }

  if (status === 504 || code === "timeout") {
    return {
      status,
      code: "timeout",
      kind: "timeout",
      title: "分析请求超时",
      message: serverMessage || "上游模型或工具分析响应超时，建议缩小查询时间范围后重试。",
      recoverable: true,
      retryable: true,
    };
  }

  if (status === 503) {
    if (code === "missing_key") {
      return {
        status,
        code,
        kind: "missing_key",
        title: "未配置 DeepSeek 密钥",
        message: serverMessage || "请在服务端配置 DEEPSEEK_API_KEY 或 .env.ai.local，然后重启 AI 服务。",
        recoverable: true,
        retryable: false,
      };
    }
    if (code === "invalid_model_config") {
      return {
        status,
        code,
        kind: "invalid_model_config",
        title: "模型配置无效",
        message: serverMessage || "请检查服务端的 DeepSeek 模型配置，然后重启 AI 服务。",
        recoverable: true,
        retryable: false,
      };
    }
    if (code === "ai_service_unreachable") {
      return {
        status,
        code,
        kind: "service_unreachable",
        title: "AI 服务未启动",
        message: serverMessage || "无法连接到本地 Health AI 服务（127.0.0.1:3002），请先运行 npm run dev:ai。",
        recoverable: true,
        retryable: true,
      };
    }
    return {
      status,
      code,
      kind: "service_unreachable",
      title: "AI 服务暂时不可用",
      message: serverMessage || "AI 服务或只读数据库暂时不可用，请稍后重试。",
      recoverable: true,
      retryable: true,
    };
  }

  if (status === 502) {
    if (code === "invalid_tool_protocol") {
      return {
        status,
        code,
        kind: "invalid_tool_protocol",
        title: "工具调用协议异常",
        message: serverMessage || "模型返回了无法验证的工具调用格式，已安全拦截，请重新发送。",
        recoverable: true,
        retryable: true,
      };
    }
    if (code === "authentication") {
      return {
        status,
        code,
        kind: "authentication",
        title: "DeepSeek 身份验证失败",
        message: serverMessage || "DeepSeek 密钥无效或已失效，请检查服务端 .env.ai.local 配置。",
        recoverable: true,
        retryable: false,
      };
    }
    return {
      status,
      code,
      kind: "upstream_error",
      title: "上游响应异常",
      message: serverMessage || "DeepSeek 返回了异常或未完成的响应，请重试。",
      recoverable: true,
      retryable: true,
    };
  }

  if (status === 400 || code === "invalid_arguments") {
    return {
      status,
      code: "invalid_arguments",
      kind: "invalid_arguments",
      title: "参数校验未通过",
      message: serverMessage || "请求参数不符合契约要求，请检查输入内容或开启新对话后重试。",
      recoverable: true,
      retryable: false,
    };
  }

  return {
    status,
    code,
    kind: "unknown",
    title: `请求失败 (${status})`,
    message: serverMessage || "AI 请求发生未知错误，请稍后重试。",
    recoverable: true,
    retryable: true,
  };
}

function mapNetworkError(err: unknown, userAborted: boolean): AiErrorInfo {
  if (userAborted) {
    return {
      status: 0,
      code: "aborted",
      kind: "aborted",
      title: "已取消等待",
      message: "已停止等待本次响应。若服务端仍在处理当前会话，稍等几秒再续聊即可避免并发冲突。",
      recoverable: true,
      retryable: true,
    };
  }
  if (err instanceof DOMException && err.name === "TimeoutError") {
    return {
      status: 504,
      code: "timeout",
      kind: "timeout",
      title: "等待响应超时",
      message: "浏览器等待超过 150 秒仍未收到完整回复，请缩小日期范围或稍后重试。",
      recoverable: true,
      retryable: true,
    };
  }
  return {
    status: 503,
    code: "ai_service_unreachable",
    kind: "service_unreachable",
    title: "无法连接本地 AI 服务",
    message: "未检测到运行中的本地 Health AI 服务（127.0.0.1:3002），请确认已执行 npm run dev:ai。",
    recoverable: true,
    retryable: true,
  };
}

export async function fetchAiHealth(signal?: AbortSignal): Promise<AiHealthResponse> {
  const timeout = AbortSignal.timeout(STATUS_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch("/api/ai/health", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: combined,
    });
  } catch (err) {
    throw new AiApiError(mapNetworkError(err, Boolean(signal?.aborted)));
  }

  const body = await readJsonSafely(res);
  if (!res.ok) {
    throw new AiApiError(mapHttpError(res.status, body));
  }
  if (!body || body.success !== true || body.service !== "ok") {
    throw new AiApiError({
      status: res.status,
      code: "invalid_health_response",
      kind: "service_unreachable",
      title: "AI 服务响应异常",
      message: "本地 /api/ai/health 未返回预期的健康检查 JSON，请检查 Vite 代理与 AI 服务端口。",
      recoverable: true,
      retryable: true,
    });
  }
  return body as unknown as AiHealthResponse;
}

export async function fetchAiUsage(signal?: AbortSignal): Promise<AiUsageResponse> {
  const timeout = AbortSignal.timeout(STATUS_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch("/api/ai/usage", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: combined,
    });
  } catch (err) {
    throw new AiApiError(mapNetworkError(err, Boolean(signal?.aborted)));
  }

  const body = await readJsonSafely(res);
  if (!res.ok) {
    throw new AiApiError(mapHttpError(res.status, body));
  }
  if (!body || body.success !== true || !body.usage) {
    throw new AiApiError({
      status: res.status,
      code: "invalid_usage_response",
      kind: "unknown",
      title: "用量读取失败",
      message: "无法解析累计用量数据。",
      recoverable: true,
      retryable: true,
    });
  }
  return body as unknown as AiUsageResponse;
}

export async function sendAiChat(
  params: { message: string; model: AiModelMode; conversationId?: string },
  signal?: AbortSignal,
): Promise<AiChatResponse> {
  const validated = validateChatPayload(params.message, params.model, params.conversationId);
  if (!validated.ok) {
    throw new AiApiError({
      status: 400,
      code: "invalid_arguments",
      kind: "invalid_arguments",
      title: "输入校验未通过",
      message: validated.reason,
      recoverable: true,
      retryable: false,
    });
  }

  const timeout = AbortSignal.timeout(CHAT_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let res: Response;
  try {
    res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      cache: "no-store",
      body: validated.body,
      signal: combined,
    });
  } catch (err) {
    throw new AiApiError(mapNetworkError(err, Boolean(signal?.aborted)));
  }

  const body = await readJsonSafely(res);
  if (!res.ok) {
    throw new AiApiError(mapHttpError(res.status, body));
  }
  if (!body || body.success !== true || typeof body.answer !== "string" || typeof body.conversationId !== "string") {
    throw new AiApiError({
      status: res.status,
      code: "invalid_response",
      kind: "upstream_error",
      title: "返回数据结构异常",
      message: "AI 服务未返回完整的回答内容，请稍后重试。",
      recoverable: true,
      retryable: true,
    });
  }
  return body as unknown as AiChatResponse;
}
