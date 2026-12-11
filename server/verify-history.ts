import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { historyColumns, historyKeys, type History } from "../src/types/history";
import { mergeWorkoutDay } from "../src/utils/workouts";
import { flatten, aggregate, calendarPoints } from "../src/utils/analytics";
process.env.HEALTH_DB = ":memory:";
const { db, upsert, records, restoreSnapshot, transaction } = await import("./db");
const { importHistory, parseCsv } = await import("./import-history");
const date = "2026-01-02";
const headers = ["日期",...Object.values(historyColumns)].join(",");
const row = (date:string,h:History) => [date,...historyKeys.map(k=>h[k] ?? "")].join(",");
const data = row(date,{ sleep_hours:7.333, bed_at:"2026-01-01 23:10:00", steps:0, workout_minutes:30, balance_kcal:-25 });
const csv = [headers,data,data].join("\r\n");
assert.deepEqual(parseCsv('\ufeffa,"b,c","d""e"\r\n'),[["a","b,c",'d"e']]);
assert.throws(()=>parseCsv('a,"b'));
upsert("daily_activity",date,{steps:111},"manual");
upsert("daily_sleep",date,{score:98},"demo");
upsert("workouts",date,{start_time:"08:00",type:"步行",duration_minutes:10},"adb");
const first = importHistory(csv);
assert.equal(first.duplicateRows,1);
assert.equal(first.conflicts[0].retained,111);
assert.equal(importHistory(csv).unchanged,1);
assert.equal(importHistory(headers+"\n"+row(date,{sleep_hrv:60})).extended,1);
const rows = records(date,date);
assert.equal(rows[0].daily_activity?.steps,111);
assert.equal(rows[0].history?.steps,0);
assert.equal(rows[0].daily_sleep?.total_minutes,440);
assert.equal(rows[0].daily_sleep?.bed_time,"23:10");
assert.equal(rows[0].daily_sleep?.score,undefined);
assert.equal(flatten(rows[0]).v.exercise,30);
assert.equal(rows[0].workouts.length,1);
assert.throws(()=>importHistory([headers,row("2025-01-01",{steps:4}),row(date,{steps:12})].join("\n")));
assert.equal(records("2025-01-01","2025-01-01").length,0);
upsert("daily_sleep",date,{score:80},"adb");
const merged = records(date,date);
assert.equal(merged[0].daily_sleep?.score,80);
assert.ok(merged[0].daily_sleep?.csv_fields?.includes("bed_time"));
db.exec("DELETE FROM daily_history; DELETE FROM daily_sleep; DELETE FROM daily_activity; DELETE FROM workouts");
transaction(()=>restoreSnapshot(merged));
const restored = records(date,date)[0];
assert.equal(restored.daily_sleep?.score,80);
assert.equal(restored.history?.balance_kcal,-25);
assert.equal(restored.workouts.length,1);
transaction(()=>restoreSnapshot(merged));
assert.equal(records(date,date)[0].workouts.length,1);
const points = calendarPoints([flatten(restored)],"2026-01-01","2026-01-03");
assert.equal(points.length,3);
assert.equal(aggregate(points,"month")[0].v.steps,111);
const collected = flatten({
  date,
  daily_activity: {source:"adb", total_kcal:2400},
  daily_diet: {source:"adb", intake_kcal:2200},
  daily_sleep: {source:"adb", night_minutes:400, deep_minutes:100},
  workouts: [
    {source:"adb", type:"户外跑步", duration_minutes:30, distance_km:5, kcal:300, max_bpm:160},
    {source:"adb", type:"自由训练", duration_minutes:60, kcal:400, max_bpm:145},
  ],
}).v;
assert.equal(collected.workout_count,2);
assert.equal(collected.workout_minutes,90);
assert.equal(collected.workout_kcal,700);
assert.equal(collected.workout_max_bpm,160);
assert.equal(collected.run_km,5);
assert.equal(collected.training_minutes,60);
assert.equal(collected.balance_kcal,-200);
assert.equal(collected.deep_pct,25);
// One observed session overlaps a two-session daily total. Only the remaining
// session contributes a summary row, even when its start time is unknown.
const detail = { type: "自由训练", source: "adb" as const, start_time: "09:00", duration_minutes: 20, kcal: 50 };
const history = { workout_types: "自由训练、瑜伽", training_count: 2, training_minutes: 55, workout_kcal: 120, workout_max_bpm: 150 };
const partial = mergeWorkoutDay({date, history, workouts: [detail]});
const summary = partial.rows.find(w => w.summary && w.type === detail.type)!;
assert.equal(summary.count, 1);
assert.equal(summary.duration_minutes, 35);
assert.equal(summary.kcal, null);
assert.equal(summary.max_bpm, null);
assert.ok(partial.rows.some(w => w.type === "瑜伽" && w.duration_minutes == null));
assert.equal(partial.minutes.get(detail.type), 55);
assert.equal(partial.energy.get(detail.type), 50);
assert.equal(partial.energy.has("瑜伽"), false);
const singleType = mergeWorkoutDay({
  date, workouts: [detail],
  history: {workout_types: detail.type, training_count: 2, training_minutes: 55, workout_kcal: 120},
});
assert.equal(singleType.rows.find(w => w.summary)?.kcal, 70);
assert.equal(singleType.energy.get(detail.type), 120);
const complete = mergeWorkoutDay({date, history, workouts: [detail, {...detail, start_time: "17:00", duration_minutes: 35}]});
assert.equal(complete.rows.filter(w => w.type === detail.type).length, 2);
assert.equal(complete.minutes.get(detail.type), 55);
const incomplete = mergeWorkoutDay({date, history, workouts: [{...detail, duration_minutes: null}]});
assert.equal(incomplete.rows.find(w => w.summary && w.type === detail.type)?.duration_minutes, null);
const zeros = mergeWorkoutDay({date, history: {workout_types: "瑜伽", workout_count: 1, workout_minutes: 0, workout_kcal: 0}, workouts: []});
assert.equal(zeros.rows[0].kcal, 0);
assert.equal(zeros.energy.get("瑜伽"), 0);
assert.equal(zeros.minutes.get("瑜伽"), 0);
if (existsSync("public/data/health-snapshot.json")) {
  const snapshot = JSON.parse(readFileSync("public/data/health-snapshot.json","utf8"));
  const dates = snapshot.records.map((d:{date:string}) => d.date);
  assert.deepEqual(dates,[...new Set(dates)].sort());
  db.exec("DELETE FROM daily_history; DELETE FROM daily_sleep; DELETE FROM daily_activity; DELETE FROM workouts");
  transaction(()=>restoreSnapshot(snapshot.records));
  for (const d of snapshot.records) {
    const result = records(d.date,d.date)[0];
    if (d.history) assert.deepEqual(result.history,d.history);
    assert.equal(new Set(d.workouts.map((w:{start_time:string;type:string}) => w.start_time+"|"+w.type)).size,d.workouts.length);
  }
}
console.log("通过：CSV 引号、重复日期、冲突回滚、跨午夜、零值、日汇总与单次运动、快照恢复和缺失日期统计。");
db.close();
