import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { configuration, selectModel, type Config } from "./config";
import type { HealthReader } from "./database";
import { runAnalysis } from "./orchestrator";
import type { Dialogue } from "./provider";
import { DeepSeekProvider, ProviderError } from "./providers/DeepSeekProvider";
import { UsageLedger } from "./usage";
import { ToolError } from "./types";
import { PriceCache, type PriceBook } from "./prices";

type Session = { history: Dialogue; touched: number; busy: boolean };
export type ChatOptions = { config?: Config; ledger?: UsageLedger; fetch?: typeof fetch; prices?: () => Promise<PriceBook> };
function parse(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ToolError("invalid_arguments");
  const p = input as Record<string,unknown>;
  if (Object.keys(p).some(k => !["model","message","conversationId"].includes(k)) ||
      typeof p.message !== "string" || !p.message.trim() || p.message.length > 4000) throw new ToolError("invalid_arguments");
  const mode = p.model === undefined ? "auto" : p.model;
  if (mode !== "auto" && mode !== "standard" && mode !== "complex") throw new ToolError("invalid_arguments");
  const id = p.conversationId;
  if (id !== undefined && (typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))
    throw new ToolError("invalid_arguments");
  return {mode,message:p.message.trim(),id} as const;
}
export function attachChat(app: Express, reader: HealthReader, options: ChatOptions = {}) {
  const config = options.config ?? configuration();
  const ledger = options.ledger ?? new UsageLedger();
  const priceCache = new PriceCache();
  const prices = options.prices ?? (() => priceCache.current());
  const sessions = new Map<string,Session>();
  const configError = !config.validModels ? new ProviderError("invalid_model_config")
    : !config.apiKey ? new ProviderError("missing_key") : undefined;
  app.get("/api/ai/health",(_,res) => res.json({success:true,service:"ok",provider:"deepseek",
    providerStatus:configError?.code ?? "ready", configured:!configError,
    keyConfigured:!!config.apiKey,modelsConfigured:config.validModels,
    models:{standard:config.standard,complex:config.complex},configurationHint:configError?.message}));
  app.get("/api/ai/usage",(_,res) => res.json({success:true,usage:ledger.summary()}));
  app.post("/api/ai/chat",async (req,res) => {
    const {mode,message,id} = parse(req.body);
    if (configError) throw configError;
    const model = selectModel(config,message,mode), requestId = randomUUID();
    const now = Date.now();
    for (const [k,s] of sessions) if (!s.busy && now-s.touched >= 30*60_000) sessions.delete(k);
    const conversationId = id ?? randomUUID();
    const session = sessions.get(conversationId) ?? {history:[],touched:now,busy:false};
    if (id && !sessions.has(id)) return void res.status(404).json({success:false,error:"conversation_expired"});
    if (session.busy) return void res.status(409).json({success:false,error:"conversation_busy"});
    if (!id && sessions.size >= 64) {
      const oldest = [...sessions].filter(([,s]) => !s.busy).sort((a,b) => a[1].touched-b[1].touched)[0];
      if (!oldest) return void res.status(429).json({success:false,error:"conversation_limit"});
      sessions.delete(oldest[0]);
    }
    session.busy = true;
    sessions.set(conversationId,session);
    try {
      const book = await prices();
      const provider = new DeepSeekProvider(config.apiKey,model,requestId,a => ledger.record(a,book),{fetch:options.fetch});
      const r = await runAnalysis(reader,provider,message,session.history);
      const usage = ledger.summary(requestId);
      session.history = [...session.history,{role:"user",content:message} as const,{role:"assistant",content:r.text} as const].slice(-8);
      session.touched = Date.now();
      const toolCalls = r.turns.flatMap(t => t.replies.map(({id,name,result}) => result.success
        ? {id,name,success:true,dateRange:result.dateRange,metadata:result.metadata}
        : {id,name,success:false,error:result.error}));
      res.json({success:true,conversationId,answer:r.text,model,toolCalls,usage});
    } finally {
      session.busy = false;
      if (!session.history.length) sessions.delete(conversationId);
    }
  });
  return ledger;
}
