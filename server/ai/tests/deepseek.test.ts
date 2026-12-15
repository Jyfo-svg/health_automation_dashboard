import test, {after} from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtempSync, rmSync, writeFileSync, readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {AddressInfo} from "node:net";
import {HealthReader} from "../database";
import {configuration,selectModel} from "../config";
import {localApp} from "../index";
import {toolSchemas} from "../registry";
import {DeepSeekProvider,ProviderError} from "../providers/DeepSeekProvider";
import {runAnalysis} from "../orchestrator";
import {estimate,tariff,tokens,UsageLedger,type Attempt} from "../usage";
import {verifiedPrices,PriceCache} from "../prices";
import type {ChatOptions} from "../chat";

const dir = mkdtempSync(join(tmpdir(),"deepseek-fixture-"));
process.env.HEALTH_TEST_DB = "1";
process.env.HEALTH_DB = join(dir,"synthetic.db");
(await import("node:fs")).writeFileSync(process.env.HEALTH_DB, "", {flag:"wx"});
const {db,upsert} = await import("../../db");
const date = "2024-02-28", range = {start:date,end:date};
upsert("daily_sleep",date,{total_minutes:417},"manual");
const reader = new HealthReader(process.env.HEALTH_DB);
after(() => {reader.close();db.close();rmSync(dir,{recursive:true,force:true});});
const key = "fixture-credential-only";
const config = configuration({DEEPSEEK_API_KEY:key},join(dir,"absent"));
const rawUsage = {prompt_tokens:100,completion_tokens:20,total_tokens:120,prompt_cache_hit_tokens:40};
function completion(message: object, finish = "stop") {
  return Response.json({choices:[{message:{role:"assistant",reasoning_content:"internal-only-marker",...message},finish_reason:finish}],usage:rawUsage});
}
function call(id:string,name:string,args:unknown) {
  return {id,type:"function",function:{name,arguments:JSON.stringify(args)}};
}
type Wire = {model:string;thinking:{type:string};tool_choice:string;max_tokens:number;tools:{function: typeof toolSchemas[number]}[];
  messages:{role:string;content:string;tool_call_id?:string;tool_calls?:ReturnType<typeof call>[]}[]};
function upstream(handler:(body:Wire)=>Response): typeof fetch {
  return async (url,init) => {
    assert.equal(url,"https://api.deepseek.com/chat/completions");
    assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("authorization"),"Bearer "+key);
    return handler(JSON.parse(String(init?.body)));
  };
}
async function http(options:ChatOptions,run:(base:string,post:(input:unknown)=>Promise<Response>)=>Promise<void>) {
  const ledger = options.ledger ?? new UsageLedger(":memory:");
  const app = localApp(reader,60,{config,prices:async()=>verifiedPrices,...options,ledger});
  const server = app.listen(0,"127.0.0.1");
  await once(server,"listening");
  const base = "http://127.0.0.1:"+(server.address() as AddressInfo).port;
  try {await run(base,input=>fetch(base+"/api/ai/chat",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)}));}
  finally {await new Promise<void>(r=>server.close(()=>r()));ledger.close();}
}
test("HTTP chat forwards all eight schemas, replays parallel tool IDs and grounded evidence; follow-up retains dialogue",async () => {
  const wires:Wire[] = [];
  const ledgerPath = join(dir,"usage.sqlite");
  await http({ledger:new UsageLedger(ledgerPath),fetch:upstream(body=>{
    wires.push(body);
    if (wires.length === 1) return completion({content:"查询证据",tool_calls:[call("d","get_daily_summary",{date}),call("s","get_sleep_data",range)]},"tool_calls");
    if (wires.length === 2) {
      const results = body.messages.filter(m=>m.role==="tool");
      assert.deepEqual(results.map(m=>m.tool_call_id),["d","s"]);
      const m = JSON.parse(results[0].content).data[0].metrics.total_minutes;
      return completion({content:`合成样本的睡眠时长为 ${m.value} ${m.unit}。`});
    }
    return completion({content:"已有对话上下文。"});
  })},async (base,post)=>{
    const response = await post({message:"分析这一天的睡眠",model:"auto"});
    assert.equal(response.status,200);
    const r = await response.json();
    assert.equal(r.model,"deepseek-flash");
    assert.equal(r.answer,"合成样本的睡眠时长为 417 min。");
    assert.deepEqual(r.toolCalls.map((t:{id:string})=>t.id),["d","s"]);
    assert.deepEqual([r.usage.promptTokens,r.usage.completionTokens,r.usage.totalTokens,r.usage.cacheHitTokens],[200,40,240,80]);
    assert.equal(r.toolCalls[0].metadata.sampleCount,1);
    assert.deepEqual(wires[0].tools.map(t=>t.function),toolSchemas);
    assert.equal(wires[0].thinking.type,"disabled");
    assert.equal(wires[1].messages.find(m=>m.role==="assistant")?.content,"查询证据");
    assert.ok(!JSON.stringify([r,wires]).includes("internal-only-marker"));
    assert.ok(!JSON.stringify(r).includes(key));
    const follow = await (await post({message:"请结合睡眠、运动和营养综合分析",conversationId:r.conversationId})).json();
    assert.equal(follow.model,"deepseek-v4-pro");
    assert.equal(follow.conversationId,r.conversationId);
    assert.ok(wires[2].messages.some(m=>m.role==="assistant" && m.content===r.answer));
    const total = await (await fetch(base+"/api/ai/usage")).json();
    assert.equal(total.usage.totalTokens,360);
  });
  const reopened = new UsageLedger(ledgerPath);
  try { assert.equal(reopened.summary().attempts,3); } finally {reopened.close();}
  const bytes = readFileSync(ledgerPath);
  for (const marker of [key,"internal-only-marker","合成样本","查询证据"]) assert.ok(!bytes.includes(Buffer.from(marker)));
});

test("all eight function calls execute against the fixture and produce matched tool messages",async () => {
  const inputs:Record<string,unknown> = {get_daily_summary:{date},compare_periods:{baseline:range,current:range,metric:"total_minutes"},
    get_health_trends:{...range,metric:"total_minutes"}};
  for (const {name} of toolSchemas) {
    let n = 0;
    const provider = new DeepSeekProvider(key,config.standard,"fixture",()=>{}, {fetch:upstream(wire=>{
      if (!n++) return completion({tool_calls:[call("fixture-id",name,inputs[name] ?? range)]},"tool_calls");
      const t = wire.messages.at(-1)!;
      assert.equal(t.tool_call_id,"fixture-id");
      const result = JSON.parse(t.content);
      assert.equal(result.success,true);
      assert.equal(result.tool,name);
      return completion({content:"完成"});
    })});
    assert.equal((await runAnalysis(reader,provider,"测试")).text,"完成");
  }
});
test("one structured request sends a complete week back under the original ID and produces a Chinese answer", async t => {
  const input = {startDate: "2024-02-26", endDate: "2024-03-03"};
  const id = "call_21_oct_0007";
  const load = t.mock.method(reader, "load");
  const requests: Wire[] = [];
  upsert("daily_activity", "2024-02-29", {steps: 0}, "adb");
  await http({fetch: upstream(wire => {
    requests.push(wire);
    if (requests.length === 1)
      return completion({content: null, tool_calls: [call(id, "get_daily_summary", input)]}, "tool_calls");
    const result = JSON.parse(wire.messages.at(-1)!.content);
    return completion({content: `共 ${result.data.length} 天，有效 ${result.metadata.sampleCount} 天，睡眠记录为 ${result.data[2].metrics.total_minutes.value} 分钟。`});
  })}, async (_, post) => {
    const response = await post({message: "请逐日汇总这七天的健康数据"});
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.answer, "共 7 天，有效 2 天，睡眠记录为 417 分钟。");
    assert.equal(body.toolCalls.length, 1);
    assert.equal(body.toolCalls[0].id, id);
    assert.equal(body.toolCalls[0].metadata.coverageRate, 2 / 7);
  });
  assert.equal(requests.length, 2);
  assert.equal(load.mock.callCount(), 1);
  const schema = requests[0].tools.find(t => t.function.name === "get_daily_summary")!.function.parameters;
  assert.deepEqual(Object.keys(schema.properties), ["date", "startDate", "endDate"]);
  const [assistant, tool] = requests[1].messages.slice(-2);
  assert.deepEqual(assistant.tool_calls, [call(id, "get_daily_summary", input)]);
  assert.equal(tool.role, "tool");
  assert.equal(tool.tool_call_id, id);
  const data = JSON.parse(tool.content).data;
  assert.equal(data[3].metrics.steps.value, 0);
  assert.equal(data[4].metrics.steps.value, null);
});
test("plain DSML fragments and inconsistent protocol fields fail closed without any database reads", async t => {
  const load = t.mock.method(reader, "load");
  const valid = call("id", "get_daily_summary", {date});
  const cases = [
    completion({content: 'invoke name="get_daily_summary"\nparameter name="date">2026-12-12'}),
    completion({content: '以下是结果 <｜DSML｜function_calls><｜DSML｜invoke name="get_daily_summary">'}),
    completion({content: '前言 &lt;parameter name="date"&gt;'}),
    completion({content: '仅文本 <tool_call>{"name":"get_daily_summary"}</tool_call>'}),
    completion({content: 'parameter NAME = "date"'}),
    completion({content: "普通文本", tool_calls: [valid]}),
    completion({content: "普通文本", tool_calls: valid}),
    completion({content: "普通文本", function_call: valid.function}),
    completion({content: "普通文本"}, "tool_calls"),
    completion({tool_calls: [valid, {...valid, id: "   "}]}, "tool_calls"),
    completion({tool_calls: [{...valid, type: "unknown"}]}, "tool_calls"),
  ];
  let index = 0;
  await http({fetch: upstream(() => cases[index++])}, async (_, post) => {
    for (const _case of cases) {
      const response = await post({message: "测试"});
      assert.equal(response.status, 502);
      const body = await response.json();
      assert.equal(body.error, "invalid_tool_protocol");
      assert.ok(!("answer" in body));
      assert.doesNotMatch(JSON.stringify(body), /invoke|parameter|DSML|get_daily_summary|普通文本/i);
    }
  });
  assert.equal(index, cases.length);
  assert.equal(load.mock.callCount(), 0);
});
test("mixed content cannot add an extra call or reappear in the next assistant message", async t => {
  const load = t.mock.method(reader, "load");
  const requests: Wire[] = [];
  await http({fetch: upstream(wire => {
    requests.push(wire);
    if (requests.length === 1) return completion({
      content: '<|DSML|invoke name="get_nutrition">',
      tool_calls: [call("actual", "get_daily_summary", {date})],
    }, "tool_calls");
    return completion({content: "查询完成。"});
  })}, async (_, post) => {
    const body = await (await post({message: "测试"})).json();
    assert.deepEqual(body.toolCalls.map((c: {name:string}) => c.name), ["get_daily_summary"]);
    assert.equal(body.answer, "查询完成。");
  });
  assert.equal(load.mock.callCount(), 1);
  assert.equal(requests[1].messages.at(-2)?.content, null);
  assert.equal(requests[1].messages.at(-1)?.tool_call_id, "actual");
});
test("invalid range goes through the registry and leaked markup on the final turn is blocked", async t => {
  const load = t.mock.method(reader, "load");
  const requests: Wire[] = [];
  await http({fetch: upstream(wire => {
    requests.push(wire);
    if (requests.length === 1)
      return completion({tool_calls: [call("invalid", "get_daily_summary", {startDate: date})]}, "tool_calls");
    return completion({content: '回复 <｜DSML｜parameter name="date">'});
  })}, async (_, post) => {
    const response = await post({message:"查询"});
    assert.equal(response.status, 502);
    assert.equal((await response.json()).error, "invalid_tool_protocol");
  });
  const tool = requests[1].messages.at(-1)!;
  assert.equal(tool.tool_call_id, "invalid");
  assert.deepEqual(JSON.parse(tool.content), {success: false, error: "invalid_arguments"});
  assert.equal(load.mock.callCount(), 0);
});
test("unknown tools, malformed JSON and invalid arguments are recoverable model-facing errors",async () => {
  let n = 0;
  const provider = new DeepSeekProvider(key,config.standard,"fixture",()=>{}, {fetch:upstream(wire=>{
    if (!n++) return completion({tool_calls:[call("x","unregistered",{}),
      {id:"y",type:"function",function:{name:"get_daily_summary",arguments:"{"}},call("z","get_sleep_data",{end:"invalid"})]},"tool_calls");
    assert.deepEqual(wire.messages.filter(m=>m.role==="tool").map(t=>JSON.parse(t.content).error),["unknown_tool","invalid_arguments","invalid_arguments"]);
    return completion({content:"参数无效，无法分析。"});
  })});
  assert.equal((await runAnalysis(reader,provider,"测试")).turns.length,1);
});
test("two rounds and four calls cap the loop; last request requests final text only",async () => {
  let n = 0;
  const provider = new DeepSeekProvider(key,config.standard,"fixture",()=>{}, {fetch:upstream(body=>{
    ++n;
    if (n === 3) assert.equal(body.tool_choice,"none");
    return completion({tool_calls:[call("a"+n,"get_sleep_data",range),call("b"+n,"get_sleep_data",range)]},"tool_calls");
  })});
  await assert.rejects(runAnalysis(reader,provider,"测试"),/call_limit/);
  assert.equal(n,3);
  const tooMany = new DeepSeekProvider(key,config.standard,"fixture",()=>{}, {fetch:upstream(()=>completion({
    tool_calls:Array.from({length:5},(_,i)=>call(String(i),"get_sleep_data",range))},"tool_calls"))});
  await assert.rejects(runAnalysis(reader,tooMany,"测试"),/call_limit/);
});
test("response validation rejects duplicate IDs, partial content and unexpected completion shapes",async () => {
  const c = call("id","get_daily_summary",{date});
  for (const r of [completion({tool_calls:[c,c]},"tool_calls"),completion({content:"partial"},"length"),Response.json({bad:true})]) {
    const p = new DeepSeekProvider(key,config.standard,"id",()=>{}, {fetch:async()=>r});
    await assert.rejects(runAnalysis(reader,p,"测试"),ProviderError);
  }
});

test("local API validates body, allowed model modes, conversation IDs, origin, safe health and missing-key guidance",async () => {
  await http({config:{...config,apiKey:""},fetch:async()=>{throw Error("unexpected network");}},async (base,post)=>{
    const health = await (await fetch(base+"/api/ai/health")).json();
    assert.equal(health.configured,false);
    assert.match(health.configurationHint,/DEEPSEEK_API_KEY/);
    for (const body of [{},{message:" "},{message:"q",model:"custom"},{message:"q",model:null},{message:"q",conversationId:"bad"},{message:"q",apiKey:"bad"}])
      assert.equal((await post(body)).status,400);
    const missing = await post({message:"q"});
    assert.equal(missing.status,503);
    assert.equal((await missing.json()).error,"missing_key");
    assert.equal((await fetch(base+"/api/ai/health",{headers:{origin:"https://example.invalid"}})).status,403);
  });
  await http({},async(base,post)=>{
    const health = await (await fetch(base+"/api/ai/health")).text();
    assert.ok(!health.includes(key));
    assert.equal((await post({message:"q",conversationId:"11111111-1111-1111-1111-111111111111"})).status,404);
  });
});

test("safe upstream errors, bounded retries, accounting on all attempts and timeout",async () => {
  for (const [code,expected,attempts] of [[402,"insufficient_balance",1],[401,"authentication",1],[429,"rate_limited",2],[503,"unavailable",2]] as const) {
    const events:Attempt[] = [];
    const p = new DeepSeekProvider(key,config.standard,"id",a=>events.push(a),{sleep:async()=>{},fetch:async()=>new Response(key,{status:code})});
    await assert.rejects(runAnalysis(reader,p,"fixture"),(e:ProviderError)=>e.code===expected && !e.message.includes(key));
    assert.equal(events.length,attempts);
    assert.ok(events.every(e=>e.status===expected && e.tokens===null));
  }
  const events:Attempt[] = [];
  const timeout = new DeepSeekProvider(key,config.standard,"id",a=>events.push(a),{sleep:async()=>{},timeoutMs:10,
    fetch:(_url,init)=>new Promise((_resolve,reject)=>{
      const guard = setTimeout(()=>reject(Error("fixture deadline")),200);
      init?.signal?.addEventListener("abort",()=>{clearTimeout(guard);reject(Error(key));},{once:true});
    })});
  await assert.rejects(runAnalysis(reader,timeout,"fixture"),(e:ProviderError)=>e.code==="timeout");
  assert.deepEqual(events.map(e=>e.status),["timeout","timeout"]);
});
test("rate-limit recovery accounts for both attempts and never retries a long Retry-After",async () => {
  const events:Attempt[] = [];
  const p = new DeepSeekProvider(key,config.standard,"r",e=>events.push(e),{sleep:async()=>{},
    fetch:async()=>events.length ? completion({content:"完成"}) : new Response(null,{status:429,headers:{"retry-after":"0"}})});
  assert.equal((await runAnalysis(reader,p,"测试")).text,"完成");
  assert.deepEqual(events.map(e=>e.status),["rate_limited","ok"]);
  const p2 = new DeepSeekProvider(key,config.standard,"r",e=>events.push(e),{fetch:async()=>new Response(null,{status:429,headers:{"retry-after":"60"}})});
  await assert.rejects(runAnalysis(reader,p2,"测试"),ProviderError);
  assert.equal(events.length,3);
});
test("pricing distinguishes peak, off-peak, weekends, public holidays, missing cache and partial usage",()=>{
  const u = tokens(rawUsage)!;
  const at = (s:string)=>new Date(s+"Z");
  assert.equal(estimate(config.standard,at("2026-12-14T01:00"),u),42240);
  assert.equal(estimate(config.standard,at("2026-12-14T04:00"),u),21120);
  assert.equal(estimate(config.complex,at("2026-12-14T06:00"),u),160160);
  for (const date of ["2026-12-13","2026-10-01","2027-02-08"]) assert.equal(tariff(at(date+"T01:30")),"off_peak");
  assert.equal(tariff(at("2026-12-14T10:00")),"off_peak");
  assert.equal(estimate(config.standard,at("2026-12-14T01:00"),{...u,hit:null}),null);
  assert.equal(tokens({prompt_tokens:0}),null);
  const ledger = new UsageLedger(":memory:");
  try {
    for (const [status,usage] of [["ok",u],["timeout",null]] as const) ledger.record({model:config.standard,requestId:"test",
      at:at("2026-12-14T01:00"),durationMs:10,status,tokens:usage});
    const r = ledger.summary();
    assert.equal(r.estimatedUsd,0.00004224);
    assert.equal(r.unpricedAttempts,1);
    assert.equal(r.unknownUsageAttempts,1);
  } finally {ledger.close();}
});
test("official price refresh parses both model columns, caches success and retains a dated fallback",async()=>{
  const rows = ["| MODEL | MODEL | MODEL | deepseek-flash(1) | deepseek-v4-pro |",
    "01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays"];
  for(const metric of ["1M INPUT TOKENS / (CACHE HIT)","1M INPUT TOKENS / (CACHE MISS)","1M OUTPUT TOKENS"])
    for(const band of ["PEAK","OFF-PEAK"]) rows.push(`| PRICING(2) | ${metric} | ${band} | $0.1 | $0.2 |`);
  let n=0;
  const prices = new PriceCache(async()=>{n++;return new Response(rows.join("\n"));});
  const [a,b] = await Promise.all([prices.current(),prices.current()]);
  assert.match(a.version,/^official:/);
  assert.equal(a.rates["deepseek-v4-pro"].off_peak.output,0.2);
  assert.equal(a,b);
  assert.equal(n,1);
  assert.equal((await new PriceCache(async()=>new Response("changed format")).current()).version,verifiedPrices.version);
});
test("server model routing and environment-file precedence",()=>{
  const file = join(dir,"fixture.env");
  writeFileSync(file,"DEEPSEEK_API_KEY=fixture-local\nDEEPSEEK_MODEL=deepseek-v4-pro\n");
  const cfg = configuration({DEEPSEEK_API_KEY:key,DEEPSEEK_MODEL:"deepseek-flash"},file);
  assert.equal(cfg.apiKey,key);
  assert.equal(configuration({},file).apiKey,"fixture-local");
  assert.equal(configuration({DEEPSEEK_MODEL:"unapproved"},file).validModels,false);
  assert.equal(selectModel(cfg,"今天的睡眠","auto"),cfg.standard);
  assert.equal(selectModel(cfg,"对比2025年和2026年","auto"),cfg.complex);
  assert.equal(selectModel(cfg,"问题","complex"),cfg.complex);
});
test("chat endpoint filters upstream error details, escaped credential echoes, and invalid model settings",async()=>{
  for (const [status,error] of [[402,"insufficient_balance"],[429,"rate_limited"]] as const) {
    await http({fetch:async()=>new Response(key,{status,headers:{"retry-after":"10"}})},async(base,post)=>{
      const r = await post({message:"今天的睡眠"});
      assert.equal(r.status,status);
      const body = await r.json();
      assert.equal(body.error,error);
      assert.ok(!JSON.stringify(body).includes(key));
      const {usage} = await (await fetch(base+"/api/ai/usage")).json();
      assert.equal(usage.unknownUsageAttempts,1);
      assert.equal(usage.estimatedUsd,null);
    });
  }
  await http({fetch:async()=>new Response(JSON.stringify({
    choices:[{finish_reason:"stop",message:{content:key}}]
  }).replace("fixture","\\u0066ixture"))},async(_,post)=>{
    const r = await post({message:"测试"});
    assert.equal(r.status,502);
    assert.ok(!(await r.text()).includes(key));
  });
  await http({config:{...config,validModels:false}},async(base,post)=>{
    const health = await (await fetch(base+"/api/ai/health")).json();
    assert.equal(health.providerStatus,"invalid_model_config");
    assert.equal((await post({message:"测试"})).status,503);
  });
});
test("a failed continuation leaves the previous conversation available for retry",async()=>{
  let attempt = 0;
  await http({fetch:upstream(wire=>{
    attempt++;
    if (attempt===2) return new Response(null,{status:402});
    if (attempt===3) assert.deepEqual(wire.messages.slice(1).map(m=>m.content),["第一问","第一答","重试"]);
    return completion({content:attempt===1 ? "第一答" : "重试成功"});
  })},async(_,post)=>{
    const {conversationId} = await (await post({message:"第一问"})).json();
    assert.equal((await post({conversationId,message:"失败"})).status,402);
    const reply = await (await post({conversationId,message:"重试"})).json();
    assert.equal(reply.answer,"重试成功");
    assert.equal(reply.usage.attempts,1);
  });
});
test("large results send a bounded error, then the model can request a narrower range",async()=>{
  let attempt = 0;
  const p = new DeepSeekProvider(key,config.standard,"fixture",()=>{}, {fetch:upstream(wire=>{
    attempt++;
    if (attempt===1) return completion({tool_calls:[call("wide","get_health_trends",{metric:"steps",end:date})]},"tool_calls");
    if (attempt===2) {
      const evidence = JSON.parse(wire.messages.at(-1)!.content);
      assert.equal(evidence.error,"evidence_too_large");
      assert.ok(!("data" in evidence));
      return completion({tool_calls:[call("short","get_health_trends",{metric:"steps",...range})]},"tool_calls");
    }
    assert.equal(wire.tool_choice,"none");
    assert.equal(JSON.parse(wire.messages.at(-1)!.content).data.length,1);
    return completion({content:"完成"});
  })});
  assert.equal((await runAnalysis(reader,p,"测试")).turns.length,2);
});
