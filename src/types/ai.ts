export type AiModelMode = "auto" | "standard" | "complex";

export type AiProviderStatus = "ready" | "missing_key" | "invalid_model_config";

export type AiSource = "daily_history" | "manual" | "adb" | "huawei" | "strava";

export interface AiHealthResponse {
  success: true;
  service: "ok";
  provider: "deepseek";
  providerStatus: AiProviderStatus;
  configured: boolean;
  keyConfigured: boolean;
  modelsConfigured: boolean;
  models: {
    standard: string;
    complex: string;
  };
  configurationHint?: string;
}

export interface AiUsageSummary {
  attempts: number;
  unknownUsageAttempts: number;
  unpricedAttempts: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cacheHitTokens: number | null;
  estimatedUsd: number | null;
  pricingVersion: string | null;
  currency: "USD";
}

export interface AiUsageResponse {
  success: true;
  usage: AiUsageSummary;
}

export interface AiToolMetadata {
  sampleCount: number;
  missingCount: number;
  coverageRate: number;
  missingRate: number;
  source: AiSource[];
  method: string;
  schemaVersion: string;
}

export type AiToolCallSummary =
  | {
      id: string;
      name: string;
      success: true;
      dateRange: { start: string; end: string };
      metadata: AiToolMetadata;
    }
  | {
      id: string;
      name: string;
      success: false;
      error: string;
    };

export interface AiChatRequest {
  message: string;
  model?: AiModelMode;
  conversationId?: string;
}

export interface AiChatResponse {
  success: true;
  conversationId: string;
  answer: string;
  model: string;
  toolCalls: AiToolCallSummary[];
  usage: AiUsageSummary;
}

export type AiErrorKind =
  | "invalid_arguments"
  | "insufficient_balance"
  | "local_only"
  | "conversation_expired"
  | "conversation_busy"
  | "conversation_limit"
  | "payload_too_large"
  | "json_required"
  | "rate_limit"
  | "rate_limited"
  | "invalid_tool_protocol"
  | "authentication"
  | "missing_key"
  | "invalid_model_config"
  | "timeout"
  | "service_unreachable"
  | "upstream_error"
  | "aborted"
  | "unknown";

export interface AiErrorInfo {
  status: number;
  code: string;
  kind: AiErrorKind;
  title: string;
  message: string;
  recoverable: boolean;
  needsNewConversation?: boolean;
  retryable?: boolean;
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  requestedMode?: AiModelMode;
  model?: string;
  toolCalls?: AiToolCallSummary[];
  usage?: AiUsageSummary;
  error?: AiErrorInfo;
  failedPrompt?: string;
  failedMode?: AiModelMode;
}
