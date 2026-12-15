import { root } from "../paths";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Model } from "./config";
import { verifiedPrices, type PriceBook } from "./prices";

export type Tokens = { prompt: number; completion: number; total: number; hit: number | null };
export function tokens(raw: unknown): Tokens | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw as Record<string,unknown>;
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const {prompt_tokens:prompt,completion_tokens:completion,total_tokens:total} = u;
  if (!count(prompt) || !count(completion) || !count(total) || total !== prompt + completion) return null;
  const detail = u.prompt_tokens_details as {cached_tokens?: unknown} | null;
  const hit = u.prompt_cache_hit_tokens ?? detail?.cached_tokens ??
    (count(u.prompt_cache_miss_tokens) ? prompt - u.prompt_cache_miss_tokens : null);
  return { prompt,completion,total,hit:count(hit) && hit <= prompt ? hit : null };
}

const holidays: Record<number,number[][]> = {
  2026:[[101,103],[215,223],[404,406],[501,505],[619,621],[925,927],[1001,1007]],
  2027:[[101,103],[205,213],[403,405],[501,505],[609,609],[915,915],[1001,1007]],
};
export function tariff(time: Date) {
  const h = time.getUTCHours(), weekday = time.getUTCDay();
  if (weekday === 0 || weekday === 6 || !((h >= 1 && h < 4) || (h >= 6 && h < 10))) return "off_peak";
  // Both UTC peak windows fall on the same calendar date in Beijing.
  const calendar = holidays[time.getUTCFullYear()];
  if (!calendar) return "unknown";
  const date = (time.getUTCMonth()+1)*100 + time.getUTCDate();
  return calendar.some(([a,b]) => date >= a && date <= b) ? "off_peak" : "peak";
}
export function estimate(model: Model, time: Date, u: Tokens | null, book = verifiedPrices) {
  const band = tariff(time);
  if (!u || u.hit == null || band === "unknown") return null;
  const rates = book.rates[model][band];
  return Math.round(1000 * (u.hit * rates.hit + (u.prompt-u.hit) * rates.miss + u.completion * rates.output));
}
export type Attempt = { requestId: string; model: Model; at: Date; durationMs: number; status: string; tokens: Tokens | null };
type UsageSummary = {
  attempts: number;
  unknownUsageAttempts: number;
  unpricedAttempts: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cacheHitTokens: number | null;
  estimatedUsd: number | null;
  pricingVersion: string | null;
};
export class UsageLedger {
  #db?: DatabaseSync;
  constructor(private path = root + "data/ai-usage.sqlite") {}
  private db() {
    if (!this.#db) {
      mkdirSync(dirname(this.path),{recursive:true});
      const db = new DatabaseSync(this.path);
      try {
        db.exec(`PRAGMA busy_timeout=3000;
          CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY, request_id TEXT NOT NULL, model TEXT NOT NULL,
          started_at TEXT NOT NULL, duration_ms INTEGER, status TEXT NOT NULL, prompt INTEGER, completion INTEGER,
          total INTEGER, cache_hit INTEGER, band TEXT, estimated_nano_usd INTEGER, pricing_version TEXT);
          CREATE INDEX IF NOT EXISTS attempts_request ON attempts(request_id)`);
        this.#db = db;
      } catch (e) { db.close(); throw e; }
    }
    return this.#db;
  }
  record(a: Attempt, book: PriceBook = verifiedPrices) {
    const u = a.tokens;
    this.db().prepare(`INSERT INTO attempts(request_id,model,started_at,duration_ms,status,prompt,completion,total,cache_hit,
      band,estimated_nano_usd,pricing_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(a.requestId,a.model,a.at.toISOString(),a.durationMs,a.status,u?.prompt ?? null,u?.completion ?? null,
        u?.total ?? null,u?.hit ?? null,tariff(a.at),estimate(a.model,a.at,u,book),book.version);
  }
  summary(requestId?: string) {
    const row = this.db().prepare(`SELECT count(*) AS attempts, count(*)-count(total) AS unknownUsageAttempts,
      count(*)-count(estimated_nano_usd) AS unpricedAttempts, sum(prompt) AS promptTokens, sum(completion) AS completionTokens,
      sum(total) AS totalTokens, sum(cache_hit) AS cacheHitTokens, sum(estimated_nano_usd) / 1e9 AS estimatedUsd,
      CASE WHEN count(DISTINCT pricing_version) > 1 THEN 'multiple' ELSE max(pricing_version) END AS pricingVersion
      FROM attempts${requestId ? " WHERE request_id=?" : ""}`).get(...(requestId ? [requestId] : [])) as UsageSummary;
    return {...row, currency:"USD" as const};
  }
  close() { this.#db?.close(); this.#db = undefined; }
}
