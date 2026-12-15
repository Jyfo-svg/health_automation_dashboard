import type { Model } from "../config";
import { limits, type AiProvider, type Conversation, type Reply, type Call, type ToolReply } from "../provider";
import { systemPrompt } from "../prompt";
import { tokens, type Attempt, type Tokens } from "../usage";

const errors = {
  missing_key:[503,"请在服务端配置 DEEPSEEK_API_KEY 或 .env.ai.local，然后重启 AI 服务。"],
  invalid_model_config:[503,"请检查服务端的 DeepSeek 模型配置。"],
  authentication:[502,"DeepSeek 身份验证失败，请检查服务端密钥。"],
  insufficient_balance:[402,"DeepSeek 余额不足。"], rate_limited:[429,"DeepSeek 限流，请稍后重试。"],
  timeout:[504,"DeepSeek 请求超时。"], unavailable:[503,"DeepSeek 暂时不可用。"],
  upstream_rejected:[502,"DeepSeek 拒绝请求。"], invalid_response:[502,"DeepSeek 响应格式异常。"],
  invalid_tool_protocol:[502,"模型返回了无法验证的工具调用格式，请重试。"],
  incomplete_response:[502,"DeepSeek 未生成完整回答。"],
} as const;
export class ProviderError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof errors, readonly retryAfterMs?: number) {
    super(errors[code][1]); this.status = errors[code][0];
  }
}

function evidence(reply: ToolReply) {
  const data = JSON.stringify(reply.result);
  if (data.length <= 64_000 || !reply.result.success) return data;
  return JSON.stringify({success:false,error:"evidence_too_large",dateRange:reply.result.dateRange,
    metadata:reply.result.metadata,hint:"请缩小日期范围或使用周月趋势、周期比较工具。"});
}

function messages(context: Conversation) {
  const list: object[] = [{role:"system",content:systemPrompt()},...(context.history ?? []),{role:"user",content:context.prompt}];
  for (const turn of context.turns) {
    list.push({role:"assistant",content:turn.content ?? null,tool_calls:turn.calls.map(c => ({
      id:c.id,type:"function",function:{name:c.name,arguments:c.rawArguments ?? JSON.stringify(c.arguments)},
    }))});
    for (const t of turn.replies) list.push({role:"tool",tool_call_id:t.id,content:evidence(t)});
  }
  return list;
}
const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// Detection only. Never extract a tool name, ID or arguments from assistant text.
export function hasToolMarkup(content: string) {
  const text = content.normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/&lt;|&#60;|&#x3c;/gi, "<")
    .replace(/&(?:vert|verbar);|&#124;|&#x7c;/gi, "|")
    .replace(/\\([<>|_])/g, "$1");
  return /[<|]\s*\/?\s*DSML\b/i.test(text) ||
    /\b(?:invoke|parameter|function|tool_call)\s+name\s*=/i.test(text) ||
    /<\s*\/?\s*(?:invoke|parameter|tool_calls?|function_calls?|function|arguments)\b/i.test(text) ||
    /["'](?:tool_calls?|function_call)["']\s*:/i.test(text);
}

function parseReply(raw: unknown, context: Conversation): Reply {
  const choice = object(raw) && Array.isArray(raw.choices) ? raw.choices[0] : null;
  if (!object(choice) || !object(choice.message) || choice.message.role !== "assistant")
    throw new ProviderError("invalid_response");
  const {tool_calls:calls,content} = choice.message;
  if (choice.message.function_call != null || choice.message.server_tool_calls != null ||
      (calls != null && !Array.isArray(calls)) || (content != null && typeof content !== "string"))
    throw new ProviderError("invalid_tool_protocol");
  const markup = typeof content === "string" && hasToolMarkup(content);
  if (choice.finish_reason === "tool_calls") {
    if (!Array.isArray(calls) || !calls.length) throw new ProviderError("invalid_tool_protocol");
    const ids = new Set(context.turns.flatMap(t => t.calls.map(c => c.id)));
    const parsed: Call[] = calls.map(c => {
      if (!object(c) || c.type !== "function" || !object(c.function) ||
          typeof c.id !== "string" || !c.id.trim() || ids.has(c.id) || hasToolMarkup(c.id) ||
          typeof c.function.name !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(c.function.name) ||
          typeof c.function.arguments !== "string")
        throw new ProviderError("invalid_tool_protocol");
      ids.add(c.id);
      let args: unknown = null;
      try { args = JSON.parse(c.function.arguments); } catch { /* Registry returns invalid_arguments for null. */ }
      return {id:c.id,name:c.function.name,rawArguments:c.function.arguments,arguments:args};
    });
    // Some replies contain both representations. Only replay the structured one.
    return {calls:parsed,content:typeof content === "string" && !markup ? content : undefined};
  }
  if (markup || (Array.isArray(calls) && calls.length)) throw new ProviderError("invalid_tool_protocol");
  if (choice.finish_reason !== "stop") throw new ProviderError("incomplete_response");
  if (typeof content !== "string" || !content.trim()) throw new ProviderError("invalid_response");
  return {text:content.trim()};
}
function upstream(response: Response) {
  const delay = response.headers.get("retry-after");
  const ms = delay == null ? undefined : /^\d+$/.test(delay) ? Number(delay)*1000 : Math.max(0,Date.parse(delay)-Date.now());
  switch (response.status) {
    case 401: case 403: return new ProviderError("authentication");
    case 402: return new ProviderError("insufficient_balance");
    case 429: return new ProviderError("rate_limited",ms);
    case 500: case 502: case 503: case 504: return new ProviderError("unavailable",ms);
    default: return new ProviderError("upstream_rejected");
  }
}
type Options = { fetch?: typeof fetch; timeoutMs?: number; sleep?: (ms:number) => Promise<void> };
export class DeepSeekProvider implements AiProvider {
  readonly name = "deepseek";
  #key: string;
  constructor(apiKey: string, readonly model: Model, private readonly requestId: string,
    private readonly record: (event: Attempt) => void, private readonly options: Options = {}) {
    if (!apiKey) throw new ProviderError("missing_key");
    this.#key = apiKey;
  }
  async complete(context: Conversation): Promise<Reply> {
    const exhausted = context.turns.length >= limits.rounds || context.turns.reduce((n,t) => n+t.calls.length,0) >= limits.calls;
    const body = JSON.stringify({model:this.model,messages:messages(context),tools:context.tools.map(fn => ({type:"function",function:fn})),
      tool_choice:exhausted ? "none" : "auto",thinking:{type:"disabled"},stream:false,max_tokens:2048});
    for (let attempt = 0;;attempt++) {
      try { return await this.request(body,context); }
      catch (e) {
        if (!(e instanceof ProviderError) || attempt >= 1 || !["unavailable","rate_limited","timeout"].includes(e.code)) throw e;
        const delay = e.retryAfterMs ?? 300;
        if (!Number.isFinite(delay) || delay > 2000) throw e;
        await (this.options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve,ms))))(delay);
      }
    }
  }
  private async request(body: string, context: Conversation): Promise<Reply> {
    const at = new Date(), signal = AbortSignal.timeout(this.options.timeoutMs ?? 30_000);
    let status = "ok", usage: Tokens | null = null;
    try {
      const response = await (this.options.fetch ?? fetch)("https://api.deepseek.com/chat/completions",{
        method:"POST",redirect:"error",headers:{Authorization:"Bearer "+this.#key,"Content-Type":"application/json"},body,signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw upstream(response);
      }
      const text = await response.text();
      let raw: unknown;
      try { raw = JSON.parse(text); } catch { throw new ProviderError("invalid_response"); }
      usage = tokens(object(raw) ? raw.usage : null);
      const reply = parseReply(raw,context);
      if (JSON.stringify(reply).includes(this.#key)) throw new ProviderError("invalid_response");
      return reply;
    } catch (error) {
      const safe = error instanceof ProviderError ? error : new ProviderError(signal.aborted ? "timeout" : "unavailable");
      status = safe.code;
      throw safe;
    } finally {
      this.record({requestId:this.requestId,model:this.model,at,durationMs:Date.now()-at.getTime(),status,tokens:usage});
    }
  }
  async *stream(context: Conversation) { yield await this.complete(context); }
}
