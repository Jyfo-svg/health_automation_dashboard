import { UsageLedger }  from "../usage";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuration, type Config } from "../config";
import { HealthReader } from "../database";
import { localApp } from "../index";
import { hasToolMarkup } from "../providers/DeepSeekProvider";

const dates = [
  "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14",
];

// Only this synthetic test inspects raw JSON. Keep the ID in memory for comparison.
function protocolCheck() {
  let expectedId: string | undefined;
  let confirmed = false;
  const inspect: typeof fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body));
    const messages = request.messages as {role:string; tool_call_id?:string; content:string}[];
    const tool = messages.at(-1);
    if (tool?.role === "tool") {
      const result = JSON.parse(tool.content);
      const rows = result.data;
      const sameId = !!expectedId && tool.tool_call_id === expectedId;
      const continuous = Array.isArray(rows) && rows.length === dates.length &&
        dates.every((date,i) => rows[i].date === date);
      confirmed = sameId && continuous && result.tool === "get_daily_summary" &&
        result.metadata.sampleCount === 2 && result.metadata.coverageRate === 2/7 &&
        rows[0].metrics.total_minutes.value === 417 && rows[1].metrics.steps.value === 0 &&
        rows.slice(2).every((r: {metrics: Record<string, {value: unknown}>}) =>
          Object.values(r.metrics).every(m => m.value === null));
      console.log("Outgoing tool evidence", {sameId, continuous, confirmed});
    }
    const response = await fetch(url, init);
    if (response.ok) {
      const raw = await response.clone().json();
      const choice = raw?.choices?.[0];
      const message = choice?.message;
      const calls = message?.tool_calls;
      const reason = choice?.finish_reason;
      const finish = ["stop","tool_calls","length","content_filter","insufficient_system_resource"].includes(reason)
        ? reason : "unknown";
      console.log("Incoming DeepSeek protocol", {
        status:response.status, finish, hasToolCalls: Array.isArray(calls), count: Array.isArray(calls) ? calls.length : 0,
        hasContent: typeof message?.content === "string" && !!message.content.trim(),
        hasToolMarkup: typeof message?.content === "string" && hasToolMarkup(message.content),
      });
      if (finish === "tool_calls" && Array.isArray(calls) && calls.length === 1) expectedId = calls[0]?.id;
    } else console.log("DeepSeek HTTP status", response.status);
    return response;
  };
  return {inspect, verified: () => confirmed};
}

// Explicit, billable smoke test. The fixture is the only database exposed to the model.
async function verify(config: Config) {
  const dir = mkdtempSync(join(tmpdir(), "health-ai-live-"));
  try {
    process.env.HEALTH_TEST_DB = "1";
    process.env.HEALTH_DB = join(dir, "fixture.db");
    (await import("node:fs")).writeFileSync(process.env.HEALTH_DB, "", {flag:"wx"});
    const { db, upsert } = await import("../../db");
    try {
      upsert("daily_sleep", dates[0], {total_minutes: 417}, "manual");
      upsert("daily_activity", dates[1], {steps: 0}, "adb");
    } finally {
      db.close();
    }
    const reader = new HealthReader(process.env.HEALTH_DB);
    const protocol = protocolCheck();
    const app = localApp(reader, 60, {ledger:new UsageLedger(join(dir,"usage.sqlite")), config: {...config, standard:"deepseek-flash"}, fetch:protocol.inspect});
    const server = app.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/api/ai/chat`, {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({
          model: "standard",
          message: "请汇总 2026-12-08 到 2026-12-14 这七天的健康概况，逐日列出睡眠分钟数和步数，缺失日也保留。用阿拉伯数字报告有效天数。只需每日汇总。",
        }),
      });
      const body = await response.json();
      if (!response.ok) {
        console.error("FAIL DeepSeek", body.error);
        process.exitCode = 1;
        return;
      }
      const [call] = body.toolCalls;
      if (!protocol.verified() || body.model !== "deepseek-flash" || body.toolCalls.length !== 1 || !call.success ||
        call.name !== "get_daily_summary" || call.dateRange.start !== dates[0] || call.dateRange.end !== dates[6] ||
        call.metadata.sampleCount !== 2 || !/\b417\b/.test(body.answer) || !/\p{Script=Han}/u.test(body.answer) ||
        hasToolMarkup(body.answer) ||
        !(body.usage.totalTokens > 0) || body.usage.unknownUsageAttempts !== 0) {
        throw Error("incomplete_verification");
      }
      console.log("PASS DeepSeek Flash, one seven-day call, original ID, Chinese answer and token accounting", body.usage);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      app.locals.usageLedger.close();
      reader.close();
    }
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
}

try {
  const config = configuration();
  if (!config.apiKey) console.log("SKIP DeepSeek live test: configure DEEPSEEK_API_KEY first.");
  else await verify(config);
} catch {
  console.error("FAIL DeepSeek synthetic-data verification");
  process.exitCode = 1;
}
