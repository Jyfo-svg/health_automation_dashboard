import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import { get } from "node:http";
import { registry, execute, toolSchemas } from "../registry";
import { HealthReader } from "../database";
import { MockAiProvider, type Call } from "../provider";
import { runAnalysis } from "../orchestrator";
import { localApp } from "../index";
import { systemPrompt } from "../prompt";

const dir = mkdtempSync(join(tmpdir(),"health-query-test-"));
const path = join(dir,"synthetic.db");
process.env.HEALTH_TEST_DB = "1";
process.env.HEALTH_DB = path;
(await import("node:fs")).writeFileSync(process.env.HEALTH_DB, "", {flag:"wx"});
const {db, upsert, saveHistory, saveSession} = await import("../../db");
const a = "2024-02-28", b = "2024-02-29", c = "2024-03-01";
const range = {start:a,end:c};
const reader = new HealthReader(path);
const api = registry;
before(() => {
  db.exec("PRAGMA wal_autocheckpoint=0");
  upsert("daily_sleep",a,{total_minutes:420,bed_time:"23:00",wake_time:"07:00",night_minutes:408},"manual");
  upsert("daily_heart_rate",a,{avg_bpm:70},"adb");
  upsert("daily_diet",a,{protein_g:0,intake_kcal:1100},"manual");
  upsert("daily_diet",b,{fat_g:22,intake_kcal:1500},"manual");
  upsert("daily_diet",c,{protein_g:98},"demo");
  upsert("daily_activity",a,{total_kcal:1500},"adb");
  saveHistory(a,{sleep_hours:6,deep_minutes:90,awake_minutes:0,sleep_hrv:40,sleep_spo2:97,steps:0});
  saveHistory(b,{steps:1200});
  upsert("workouts",a,{type:"自由训练",start_time:"10:30",duration_minutes:30,kcal:175},"adb");
  saveSession(a,{type:"篮球",source:"huawei",start_time:"14:30",duration_minutes:40,kcal:300});
  saveSession(a,{type:"骑行",source:"huawei",start_time:"09:01",duration_minutes:31,distance_km:10,kcal:199});
  saveSession(b,{type:"骑行",source:"huawei",start_time:"09:01",duration_minutes:32});
  const insert = db.prepare("INSERT INTO strava_rides VALUES(?,?)");
  for (const [i,date] of [a,b].entries()) insert.run(String(i),JSON.stringify({id:String(i),date,start:"09:00:10",km:10,
    moving:30,elapsed:32,speed:20,peak:35,ascent:0,kcal:200,hr:130,maxHr:160,cadence:75}));
});
after(() => { reader.close(); db.close(); rmSync(dir,{recursive:true,force:true}); });

test("get_daily_summary reports dated evidence and field completeness",() => {
  const [d] = api.get_daily_summary.execute(reader,{date:a}).data;
  assert.equal(d.date,a);
  assert.equal(d.metrics.steps.value,0);
  assert.ok(d.missingMetrics.includes("resting_bpm"));
  assert.ok(d.completeness > 0 && d.completeness < 1);
  assert.ok(d.lastUpdatedAt);
});
test("one read-only daily summary spans seven consecutive dates, including leap day and empty days", t => {
  const load = t.mock.method(reader, "load");
  const result = api.get_daily_summary.execute(reader, { startDate: "2024-02-26", endDate: "2024-03-03" });
  assert.equal(load.mock.callCount(), 1);
  assert.deepEqual(load.mock.calls[0].arguments, [{start: "2024-02-26", end: "2024-03-03"}]);
  assert.deepEqual(result.data.map(d => d.date), [
    "2024-02-26", "2024-02-27", a, b, c, "2024-03-02", "2024-03-03",
  ]);
  assert.deepEqual(result.data.map(d => d.metrics.steps.value), [null, null, 0, 1200, null, null, null]);
  assert.equal(result.data[2].metrics.protein_g.value, 0);
  assert.equal(result.data[3].metrics.protein_g.value, null);
  for (const index of [0, 1, 4, 5, 6]) {
    const gap = result.data[index];
    assert.ok(Object.values(gap.metrics).every(m => m.value === null && m.source.length === 0));
    assert.equal(gap.lastUpdatedAt, null);
    assert.equal(gap.completeness, 0);
  }
  assert.equal(result.metadata.sampleCount, 2);
  assert.equal(result.metadata.missingCount, 5);
  assert.equal(result.metadata.coverageRate, 2 / 7);
  assert.deepEqual(result.metadata.source, ["adb", "daily_history", "huawei", "manual", "strava"]);
});
test("daily summary accepts exactly one complete date form with inclusive 31-day bounds", () => {
  const summary = api.get_daily_summary;
  assert.deepEqual(summary.execute(reader, {date: a}), summary.execute(reader, {startDate: a, endDate: a}));
  assert.equal(summary.execute(reader, {startDate: "2024-01-01", endDate: "2024-01-31"}).data.length, 31);
  for (const input of [
    {}, {startDate: a}, {endDate: b}, {date: a, startDate: a}, {date: a, endDate: b},
    {date: a, startDate: a, endDate: b}, {startDate: b, endDate: a}, {startDate: a, endDate: "2024-02-30"},
    {startDate: a, endDate: "2999-12-14"}, {startDate: "2024-01-01", endDate: "2024-02-01"},
    {startDate: a, endDate: b, sql: "select 1"},
  ]) assert.throws(() => summary.execute(reader, input), /invalid_arguments/);
});
test("daily summary evaluates today at midnight in Shanghai", t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.parse("2026-12-13T15:59:59Z")});
  const input = {startDate: "2026-12-08", endDate: "2026-12-14"};
  assert.throws(() => api.get_daily_summary.validate(input), /invalid_arguments/);
  t.mock.timers.tick(1000);
  assert.match(systemPrompt(), /2026-12-08 至 2026-12-14/);
  const result = api.get_daily_summary.execute(reader, input);
  assert.equal(result.data.length, 7);
  assert.equal(result.data[6].date, input.endDate);
  assert.equal(result.metadata.coverageRate, 0);
});
test("get_sleep_data merges CSV fields, preserves zero and derives night efficiency",() => {
  const r = api.get_sleep_data.execute(reader,range);
  assert.equal(r.metadata.sampleCount,1);
  assert.equal(r.metadata.missingCount,2);
  const [d,gap] = r.data;
  assert.equal(d.metrics.total_minutes.value,420);
  assert.deepEqual(d.metrics.total_minutes.source,["manual"]);
  assert.deepEqual(d.metrics.deep_minutes.source,["daily_history"]);
  assert.equal(d.metrics.awake_minutes.value,0);
  assert.equal(d.metrics.efficiency_pct.value,85);
  assert.equal(d.metrics.efficiency_pct.estimated,true);
  assert.equal(gap.metrics.total_minutes.value,null);
});
test("get_heart_rate keeps sleep HRV and SpO2 distinct from daily heart rate",() => {
  const m = api.get_heart_rate.execute(reader,range).data[0].metrics;
  assert.equal(m.resting_bpm.value,null);
  assert.equal(m.avg_bpm.value,70);
  assert.equal(m.sleep_hrv.unit,"ms");
  assert.equal(m.sleep_hrv.value,40);
  assert.equal(m.sleep_spo2.value,97);
});
test("get_nutrition distinguishes absent protein, recorded zero and demonstration rows",() => {
  const [first,second,third] = api.get_nutrition.execute(reader,range).data;
  assert.equal(first.metrics.protein_g.value,0);
  assert.equal(second.metrics.protein_g.value,null);
  assert.equal(third.metrics.protein_g.value,null);
  assert.equal(first.metrics.balance_kcal.value,-400);
  assert.deepEqual(first.metrics.balance_kcal.source,["adb","manual"]);
  assert.equal(second.metrics.balance_kcal.value,null);
});
test("get_workout_history retains all sports, matches riding once, flags ambiguous evidence",() => {
  const [first,second] = api.get_workout_history.execute(reader,range).data;
  assert.deepEqual(first.sessions.map(s => s.type).sort(),["力量训练","篮球","户外骑行"].sort());
  assert.equal(first.metrics.workout_count.value,3);
  assert.equal(first.metrics.workout_minutes.value,100);
  assert.equal(first.metrics.workout_kcal.value,675);
  assert.equal(first.sessions.find(s => s.source === "strava")?.match,"matched");
  assert.ok(second.sessions.some(s => s.match === "possible_duplicate"));
  assert.equal(second.metrics.workout_count.value,null);
});
test("get_cycling_stats reports measured sums, speed, peak, HR and cadence",() => {
  const [first,second] = api.get_cycling_stats.execute(reader,range).data;
  const m = first.metrics;
  assert.deepEqual([m.ride_count.value,m.ride_km.value,m.ride_minutes.value,m.ride_speed.value,m.ride_peak.value,
    m.ride_ascent.value,m.ride_hr.value,m.ride_kcal.value,m.ride_cadence.value],[1,10,30,20,35,0,130,200,75]);
  assert.equal(second.possibleDuplicates,1);
  assert.equal(second.metrics.ride_count.value,null);
  assert.equal(api.get_cycling_stats.execute(reader,{...range,grain:"week"}).data[0].period,"2024-02-26");
  assert.equal(api.get_cycling_stats.execute(reader,{...range,grain:"month"}).data.length,2);
});
test("compare_periods uses observed day means and handles signed and zero baselines",() => {
  const compare = (metric:string) => api.compare_periods.execute(reader,{baseline:{start:a,end:a},current:{start:b,end:c},metric}).data[0];
  const steps = compare("steps");
  assert.equal(steps.current.sampleCount,1);
  assert.equal(steps.current.coverageRate,0.5);
  assert.equal(steps.change.value,1200);
  assert.equal(steps.percentChange.value,null);
  const intake = api.compare_periods.execute(reader,{baseline:{start:a,end:a},current:range,metric:"intake_kcal"}).data[0];
  assert.equal(intake.current.value,1300);
  assert.equal(intake.change.value,200);
  assert.equal(intake.percentChange.value,200/1100*100);
});
test("get_health_trends retains all 400 days, empty buckets, valid counts and sources",() => {
  const args = { start:"2023-03-01",end:"2024-04-03",metric:"steps" };
  const r = api.get_health_trends.execute(reader,args);
  assert.equal(r.data.length,400);
  assert.equal(r.metadata.coverageRate,2/400);
  assert.deepEqual(r.metadata.source,["daily_history"]);
  assert.equal(r.data.find(d => d.period === b)?.changeFromPrevious.value,1200);
  assert.equal(r.data.find(d => d.period === c)?.changeFromPrevious.value,null);
  const feb = api.get_health_trends.execute(reader,{...args,grain:"month"}).data.find(d => d.period==="2024-02")!;
  assert.equal(feb.statistic.value,600);
  assert.equal(feb.statistic.coverageRate,2/29);
  assert.equal(r.data[0].statistic.value,null);
});
test("calendar, span, closed schemas and registry boundaries",() => {
  for (const args of [{start:"2023-02-29"},{end:"2999-01-01"},{start:"2024-2-1"},{start:c,end:a},
    {start:"2024-01-01",end:"2024-02-01"},{...range,sql:"SELECT 1"},null,[],JSON.parse('{"__proto__":{}}')])
    assert.throws(() => api.get_sleep_data.execute(reader,args),/invalid_arguments/);
  assert.equal(api.get_sleep_data.execute(reader,{end:b}).data.length,31);
  for (const metric of ["toString","sqlite_schema","bad"])
    assert.throws(() => api.get_health_trends.execute(reader,{...range,metric}),/invalid_arguments/);
  assert.throws(() => api.get_health_trends.execute(reader,{start:"2023-02-28",end:"2024-04-03",metric:"steps"}),/invalid_arguments/);
  assert.throws(() => api.compare_periods.execute(reader,{baseline:{start:a},current:range,metric:"steps"}),/invalid_arguments/);
  assert.throws(() => api.get_cycling_stats.execute(reader,{...range,grain:"quarter"}),/invalid_arguments/);
  assert.throws(() => execute(reader,"constructor",{}),/unknown_tool/);
  assert.equal(toolSchemas.length,8);
});
test("archive totals, residual sessions and non-overlapping Strava rides",() => {
  const date = "2023-01-02";
  saveHistory(date,{workout_types:"篮球、力量训练",basketball_count:1,basketball_minutes:50,
    training_count:2,training_minutes:60,workout_count:3,workout_minutes:110,workout_kcal:700});
  upsert("workouts",date,{type:"力量训练",start_time:"08:00",duration_minutes:20,kcal:100},"manual");
  db.prepare("INSERT INTO strava_rides VALUES(?,?)").run("extra",JSON.stringify({id:"extra",date,start:"18:00",
    km:5,moving:15,kcal:100}));
  const [result] = api.get_workout_history.execute(reader,{start:date,end:date}).data;
  assert.equal(result.metrics.workout_count.value,4);
  assert.equal(result.metrics.workout_minutes.value,125);
  assert.equal(result.metrics.workout_kcal.value,800);
  const remainder = result.sessions.find(s => s.kind === "historical_summary" && s.type === "力量训练");
  assert.equal(remainder?.metrics.workout_minutes.value,40);
  assert.deepEqual(remainder?.metrics.workout_minutes.source,["daily_history","manual"]);
  assert.equal(remainder?.metrics.workout_kcal.value,null);
});
test("observed efficiency wins over proxy; estimates propagate into period summaries",() => {
  const date = "2023-01-03";
  upsert("daily_sleep",date,{efficiency_pct:90,night_minutes:350,bed_time:"22:00",wake_time:"07:00"},"adb");
  const recorded = api.get_sleep_data.execute(reader,{start:date,end:date}).data[0].metrics.efficiency_pct;
  assert.equal(recorded.value,90);
  assert.equal(recorded.estimated,false);
  const [comparison] = api.compare_periods.execute(reader,{baseline:{start:date,end:date},current:range,metric:"efficiency_pct"}).data;
  assert.equal(comparison.current.estimated,true);
  assert.equal(comparison.change.estimated,true);
  assert.equal(comparison.current.missingRate,2/3);
});
test("a recorded zero-session archive cannot duplicate a positive Strava ride",() => {
  const date = "2023-01-04";
  saveHistory(date,{workout_types:"骑行",workout_count:0,workout_minutes:0,workout_kcal:0});
  db.prepare("INSERT INTO strava_rides VALUES(?,?)").run("zero-day",JSON.stringify({id:"zero-day",date,start:"12:00",
    km:4,moving:10,kcal:80}));
  const [result] = api.get_cycling_stats.execute(reader,{start:date,end:date}).data;
  assert.equal(result.possibleDuplicates,0);
  assert.equal(result.metrics.ride_count.value,1);
  assert.equal(result.metrics.ride_km.value,4);
});
test("exclusive span boundaries for every range tool",() => {
  for (const name of ["get_sleep_data","get_heart_rate","get_nutrition","get_workout_history","get_cycling_stats","get_health_trends"] as const) {
    const tool = api[name], end = "2024-12-31";
    const start = (n:number) => new Date(Date.parse(end) - n * 86400000).toISOString().slice(0,10);
    const args = name === "get_health_trends" ? {metric:"steps"} : {};
    assert.equal(tool.validate({...args,start:start(tool.maxDays-1),end}).range.end,end);
    assert.throws(()=>tool.validate({...args,start:start(tool.maxDays),end}),/invalid_arguments/);
  }
});
test("initialized empty database has no fabricated metrics",() => {
  const emptyPath = join(dir,"empty.db"), empty = new DatabaseSync(emptyPath);
  for (const r of db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) empty.exec(String(r.sql));
  empty.close();
  const er = new HealthReader(emptyPath);
  try {
    for (const name of Object.keys(api)) {
      const args = name === "get_daily_summary" ? {date:a} : name === "compare_periods" ? {baseline:range,current:range,metric:"steps"}
        : name === "get_health_trends" ? {...range,metric:"steps"} : range;
      const r = execute(er,name,args);
      assert.equal(r.metadata.sampleCount,0);
      assert.deepEqual(r.metadata.source,[]);
    }
  } finally { er.close(); }
});
test("independent read-only connection sees committed WAL, rejects DML at SQLite level",t => {
  // Capture the actual AI connection only in this test. Probe a disposable fixture.
  let handle: DatabaseSync | undefined;
  const prepare = DatabaseSync.prototype.prepare;
  const spy = t.mock.method(DatabaseSync.prototype,"prepare",function(this:DatabaseSync,sql:string) {
    handle = this; return prepare.call(this,sql);
  });
  assert.ok(statSync(path+"-wal").size > 0);
  db.exec("BEGIN");
  try {
    upsert("daily_diet",c,{protein_g:11},"manual");
    assert.equal(api.get_nutrition.execute(reader,{start:c,end:c}).data[0].metrics.protein_g.value,null);
  } finally { db.exec("ROLLBACK"); }
  api.get_daily_summary.execute(reader,{date:a});
  spy.mock.restore();
  assert.ok(handle && handle !== db);
  assert.equal(handle.prepare("PRAGMA query_only").get()?.query_only,1);
  handle.exec("PRAGMA query_only=OFF");
  try {
    for (const sql of ["INSERT INTO settings VALUES('probe','1')","UPDATE settings SET value='0'","DELETE FROM settings"])
      assert.throws(() => handle!.exec(sql),/readonly/i);
  } finally { handle.exec("PRAGMA query_only=ON"); }
});
test("Mock completes multi-turn calls including unknown tools, invalid arguments and database errors",async () => {
  const call = (name:string,args:unknown,id:string):Call => ({name,arguments:args,id});
  const mock = new MockAiProvider([[call("get_daily_summary",{date:a},"a")],
    [call("unknown",{},"b"),call("get_sleep_data",{end:"bad"},"c")]]);
  const r = await runAnalysis(reader,mock,"fixture");
  assert.match(r.text,/开发 Mock/);
  assert.deepEqual(r.turns.flatMap(t=>t.replies.map(v=>v.result.success ? "ok" : v.result.error)),["ok","unknown_tool","invalid_arguments"]);
  const bad = new HealthReader(path);
  bad.close();
  const error = await runAnalysis(bad,new MockAiProvider([[call("get_sleep_data",range,"d")]]),"fixture");
  assert.deepEqual(error.turns[0].replies[0].result,{success:false,error:"database_error"});
  const many = new MockAiProvider(Array.from({length:5},()=>[call("unknown",{},"e")]));
  await assert.rejects(runAnalysis(reader,many,"fixture"),/call_limit/);
});
test("local developer HTTP entry points, origin, content, size and request limits",async () => {
  const server = localApp(reader,6).listen(0,"127.0.0.1");
  await new Promise<void>(r=>server.once("listening",r));
  try {
    const base = "http://127.0.0.1:"+(server.address() as AddressInfo).port;
    const url = base+"/dev/ai/tools/get_sleep_data";
    assert.equal((await fetch(url,{headers:{Origin:"https://example.invalid"}})).status,403);
    const hostStatus = await new Promise(resolve => get(base+"/dev/ai/tools",{headers:{host:"untrusted.invalid"}},res => {
      res.resume();
      resolve(res.statusCode);
    }));
    assert.equal(hostStatus,403);
    const post = (u:string,body:string) => fetch(u,{method:"POST",headers:{"Content-Type":"application/json",Origin:base},body});
    const tools = await fetch(base+"/dev/ai/tools");
    assert.equal((await tools.json()).length,8);
    assert.equal(tools.headers.get("access-control-allow-origin"),null);
    assert.equal((await fetch(url,{method:"POST",body:"x"})).status,415);
    assert.equal((await post(url,"x".repeat(9000))).status,413);
    assert.equal((await post(url,"{")).status,400);
    assert.equal((await (await post(url,JSON.stringify(range))).json()).tool,"get_sleep_data");
    const mock = await (await post(base+"/dev/ai/mock",JSON.stringify({date:a}))).json();
    assert.equal(mock.provider,"development-mock");
    assert.equal((await fetch(base+"/dev/ai/tools")).status,429);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
