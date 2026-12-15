import {createHash} from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nutrition } from "../src/utils/nutrition";
import { flatten, aggregate, average, balanceScore } from "../src/utils/analytics";
import { correctConfirmedDiet } from "./correct-diet";
import { HealthReader } from "./ai/database";
import { registry } from "./ai/registry";
process.env.HEALTH_TEST_DB="1";
process.env.HEALTH_DB=":memory:";
const {db,records,restoreSnapshot}=await import("./db");
const date="2026-06-27";
const fixture:any={date,workouts:[],history:{intake_kcal:2546,total_kcal:2482,balance_kcal:64,protein_g:126.509},
  daily_diet:{date,source:"adb",updated_at:"2026-12-10 15:15:47",breakfast_kcal:151,lunch_kcal:748,dinner_kcal:1178,snack_kcal:2515,intake_kcal:2077},
  daily_activity:{date,source:"adb",total_kcal:2515,updated_at:"2026-12-10 15:15:47"}};
test("confirmed meals persist in SQLite, preserve archive and metadata, agree with snapshot and all consumers",()=>{
  restoreSnapshot([fixture,{date:"2026-06-26",workouts:[],daily_diet:{date:"2026-06-26",source:"manual",intake_kcal:0}}]);
  const archive=db.prepare("SELECT payload FROM daily_history WHERE date=?").get(date)!.payload;
  const neighbor=db.prepare("SELECT * FROM daily_diet WHERE date='2026-06-26'").get();
  correctConfirmedDiet(db);correctConfirmedDiet(db);
  assert.equal(db.prepare("SELECT payload FROM daily_history WHERE date=?").get(date)!.payload,archive);
  assert.deepEqual(db.prepare("SELECT * FROM daily_diet WHERE date='2026-06-26'").get(),neighbor);
  const day=records(date,date)[0],n=nutrition(day);
  assert.deepEqual(n.values,{breakfast_kcal:151,lunch_kcal:748,dinner_kcal:1178,snack_kcal:520,intake_kcal:2597,total_kcal:2515,balance_kcal:82});
  assert.equal((day.daily_diet as any).updated_at,fixture.daily_diet.updated_at);
  assert.equal(day.daily_diet?.source,"adb");
  const snap=JSON.parse(readFileSync("public/data/health-snapshot.json","utf8")).records.find((x:any)=>x.date===date);
  assert.deepEqual(nutrition(snap).values,n.values);
  assert.equal(snap.history.intake_kcal,2546);assert.equal(snap.history.balance_kcal,64);
  const p=flatten(day);assert.equal(p.v.balance_kcal,82);assert.equal(p.v.deficit,-82);
  assert.equal(average([p],"balance_kcal"),82);assert.equal(balanceScore(average([p],"balance_kcal")!),100);
  assert.equal(aggregate([p],"day")[0].v.intake_kcal,2597);
  // Use the actual readRecords output, without a production connection.
  const reader={snapshot:(f:()=>unknown)=>f(),load:()=>({days:[day],rides:[]})} as unknown as HealthReader;
  const range={start:date,end:date};
  const nutritionResult=registry.get_nutrition.execute(reader,range);
  for(const [key,value] of Object.entries(n.values))assert.equal(nutritionResult.data[0].metrics[key].value,value);
  assert.equal(nutritionResult.metadata.nutritionEvidence?.[0].conflicts.find(x=>x.field==="intake_kcal")?.difference,51);
  assert.match(nutritionResult.metadata.nutritionEvidence![0].correction!,/520/);
  assert.equal(registry.get_daily_summary.execute(reader,{date}).data[0].metrics.snack_kcal.value,520);
  assert.equal(registry.compare_periods.execute(reader,{baseline:range,current:range,metric:"balance_kcal"}).data[0].current.value,82);
  assert.equal(registry.get_health_trends.execute(reader,{...range,metric:"balance_kcal",grain:"day"}).data[0].statistic.value,82);
  for(const name of ["get_sleep_data","get_heart_rate","get_workout_history","get_cycling_stats"] as const)
    assert.equal(registry[name].execute(reader,range).success,true);
  db.prepare("UPDATE daily_diet SET snack_kcal=521 WHERE date=?").run(date);
  assert.throws(()=>correctConfirmedDiet(db));assert.equal(db.prepare("SELECT snack_kcal FROM daily_diet WHERE date=?").get(date)?.snack_kcal,521);
  db.close();
});
test("zero, explicit null and absent metrics remain distinct",()=>{
  const base:any={date,workouts:[],history:{intake_kcal:25,total_kcal:20}};
  assert.equal(nutrition({...base,daily_diet:{source:"adb",intake_kcal:0}}).values.intake_kcal,0);
  assert.equal(nutrition({...base,daily_diet:{source:"adb",intake_kcal:null}}).values.intake_kcal,null);
  assert.equal(nutrition(base).values.intake_kcal,25);
  assert.equal(nutrition({date,workouts:[]}).values.intake_kcal,null);
});

test("all other dates, the raw CSV projection and cycling snapshot remain unchanged",()=>{
  const s=JSON.parse(readFileSync("public/data/health-snapshot.json","utf8"));
  const sha=(value:string)=>createHash("sha256").update(value).digest("hex");
  assert.equal(sha(JSON.stringify(s.records.filter((d:any)=>d.date!=="2026-06-27"))),"a2b5ad9085ac351f1c89c989584ee72083f205dfb986fe683ad7a326ad4444e6");
  assert.equal(sha(JSON.stringify(s.records.map((d:any)=>[d.date,d.history]))),"147085fbc4f9d803b81fd3f5a930d11c6402851ae2db2859711cbe6c91024688");
  assert.equal(sha(readFileSync("public/data/cycling-snapshot.json","utf8")),"661b54da79e1087d5a6fadc030895927b8a45dbab3a4143ad6011331deaa6874");
});
