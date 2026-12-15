import express from "express";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { HealthReader } from "./database";
import { execute, toolSchemas } from "./registry";
import { MockAiProvider } from "./provider";
import { runAnalysis } from "./orchestrator";
import { ToolError } from "./types";
import { attachChat, type ChatOptions } from "./chat";
import { ProviderError } from "./providers/DeepSeekProvider";

// Independent opt-in developer API. No collector startup hooks or browser CORS.
export function localApp(reader: HealthReader, requestsPerMinute = 60, chatOptions: ChatOptions = {}) {
  const app = express();
  let windowStart = Date.now(), requests = 0;
  app.disable("x-powered-by");
  app.use((req,res,next) => {
    const host = req.get("host"), origin = req.get("origin");
    const {localPort,remoteAddress} = req.socket;
    const hosts = [`127.0.0.1:${localPort}`, `localhost:${localPort}`];
    res.set("Cache-Control","no-store");
    if (remoteAddress !== "127.0.0.1" || !host || !hosts.includes(host) ||
      (origin !== undefined && origin !== "http://" + host) || req.get("sec-fetch-site") === "cross-site")
      return void res.status(403).json({error:"local_only"});
    if (Date.now() - windowStart >= 60000) { windowStart = Date.now(); requests = 0; }
    if (++requests > requestsPerMinute) return void res.status(429).json({error:"rate_limit"});
    if (req.method === "POST" && !req.is("application/json")) return void res.status(415).json({error:"json_required"});
    next();
  });
  app.use(express.json({limit:"8kb", inflate:false}));
  app.locals.usageLedger = attachChat(app,reader,chatOptions);
  app.get("/dev/ai/tools",(_,res) => res.json(toolSchemas));
  app.post("/dev/ai/tools/:name",(req,res) => res.json(execute(reader,req.params.name,req.body)));
  app.post("/dev/ai/mock",async (req,res) => {
    const result = await runAnalysis(reader,new MockAiProvider([[{id:"demo",name:"get_daily_summary",arguments:req.body}]]),"演示日汇总");
    res.json(result);
  });
  app.use(((e,_req,res,_next) => {
    if (e instanceof ProviderError) return void res.status(e.status).json({success:false,error:e.code,message:e.message});
    const status = e instanceof ToolError ? (e.code === "database_error" ? 503 : 400) :
      typeof e.status === "number" && [400,413,415].includes(e.status) ? e.status : 503;
    res.status(status).json({success:false,error:e instanceof ToolError ? e.code : status === 503 ? "database_error" : "invalid_request"});
  }) as express.ErrorRequestHandler);
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reader = new HealthReader();
  const app = localApp(reader);
  const server = app.listen(Number(process.env.AI_PORT ?? 3002),"127.0.0.1",() => {
    console.log(`Local development Health AI API on 127.0.0.1:${(server.address() as AddressInfo).port}`);
  });
  server.once("close",() => { reader.close(); app.locals.usageLedger.close(); });
  process.once("SIGTERM",() => server.close());
  process.once("SIGINT",() => server.close());
}
