import { healthPath } from "../../paths";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { day, validDate } from "../../../src/types/health";
import { dailyTables } from "../../history";
import { HealthReader } from "../database";
import { registry, execute } from "../registry";
import { today } from "../validation";
import type { Measure, Name } from "../types";

// Independent, read-only oracle. Log pass/fail labels only (including on assertion failure).
const path = healthPath();
function run() {
  const oracle = new DatabaseSync(path,{readOnly:true});
  const reader = new HealthReader(path);
  const prepare = DatabaseSync.prototype.prepare, exec = DatabaseSync.prototype.exec;
  const writes = /\b(?:INSERT|DELETE|UPDATE|REPLACE|CREATE|DROP|ALTER|ATTACH|DETACH|VACUUM)\b/i;
  const sql = mock.method(DatabaseSync.prototype,"prepare",function(this:DatabaseSync,statement:string) {
    assert.ok(/^SELECT\b/i.test(statement) && !writes.test(statement) && !statement.includes(";"));
    return prepare.call(this,statement);
  });
  const control = mock.method(DatabaseSync.prototype,"exec",function(this:DatabaseSync,statement:string) {
    assert.ok(["BEGIN","COMMIT","ROLLBACK"].includes(statement));
    return exec.call(this,statement);
  });
  try {
    const last = today();
    const dateFrom = [
      ...[...dailyTables,"workouts"].map(t => `SELECT date FROM ${t} WHERE source <> 'demo'`),
      "SELECT date FROM daily_history","SELECT date FROM huawei_sessions","SELECT json_extract(payload,'$.date') AS date FROM strava_rides",
    ].join(" UNION ");
    const dates = oracle.prepare(`SELECT date FROM (${dateFrom}) WHERE date <= ? ORDER BY date`).all(last).map(r=>String(r.date));
    assert.ok(dates.length && dates.every(validDate));
    const earliest = dates[0], latest = dates.at(-1)!;
    // Verify every covered date from the first to the last, including gaps between windows.
    const loaded = new Set<string>();
    const sleepDates = oracle.prepare(`SELECT date FROM daily_sleep WHERE source <> 'demo' AND total_minutes IS NOT NULL
      UNION SELECT date FROM daily_history WHERE json_type(payload,'$.sleep_hours') IN ('real','integer')`).all();
    const expectedSleep = new Set(sleepDates.map(r => String(r.date)));
    let sawSleep = false;
    for (let start = earliest; start <= latest;) {
      const end = [day(399,new Date(start+"T12:00:00")),latest].sort()[0];
      const batch = reader.snapshot(()=>reader.load({start,end}));
      for (const d of batch.days) if (d.history || d.workouts.length || dailyTables.some(t => d[t])) loaded.add(d.date);
      for (const r of batch.rides) loaded.add(r.date);
      const trend = registry.get_health_trends.execute(reader,{start,end,metric:"total_minutes"});
      for (const row of trend.data) {
        assert.ok((row.statistic.value != null) === expectedSleep.has(row.period));
        if (row.statistic.value != null) sawSleep = true;
      }
      start = day(1,new Date(end+"T12:00:00"));
    }
    assert.ok(sawSleep && loaded.size === dates.length && dates.every(d => loaded.has(d)));
    const range = {start:day(-6,new Date(latest+"T12:00:00")), end:latest};
    const nutritionDate = oracle.prepare("SELECT max(date) AS d FROM daily_diet WHERE source <> 'demo' AND date<=?").get(last)?.d;
    const rideDate = oracle.prepare("SELECT max(json_extract(payload,'$.date')) AS d FROM strava_rides WHERE json_extract(payload,'$.date')<=?").get(last)?.d;
    for (const name of Object.keys(registry) as Name[]) {
      let args: unknown = range;
      if (name === "get_daily_summary") args = {date:latest};
      if (name === "get_cycling_stats" && typeof rideDate === "string") args = {start:rideDate,end:rideDate,grain:"week"};
      if (name === "get_nutrition" && typeof nutritionDate === "string") args = {start:nutritionDate,end:nutritionDate};
      if (name === "get_health_trends") args = {...range,grain:"month",metric:"steps"};
      if (name === "compare_periods") args = {baseline:{start:earliest,end:earliest},current:range,metric:"total_minutes"};
      const r = execute(reader,name,args);
      assert.ok(r.success && r.tool === name && validDate(r.dateRange.start) && validDate(r.dateRange.end) && r.data.length > 0);
      assert.ok(r.metadata.coverageRate >= 0 && r.metadata.coverageRate <= 1 && Array.isArray(r.metadata.source));
      function inspect(item: unknown) {
        if (!item || typeof item !== "object") return;
        if ("value" in item) {
          const m = item as Measure;
          assert.ok((m.value === null || Number.isFinite(m.value)) && m.unit && m.method && Array.isArray(m.source));
        }
        Object.values(item).forEach(inspect);
      }
      inspect(r.data);
      console.log("PASS",name);
    }
    assert.ok(sql.mock.callCount() > 0 && control.mock.callCount() > 0);
    console.log("PASS read-only SQLite, historical date coverage, sleep-series coverage, SELECT-only query audit");
  } finally {
    sql.mock.restore(); control.mock.restore(); reader.close(); oracle.close();
  }
}
try { run(); } catch { console.error("FAIL local integration (health values suppressed)"); process.exitCode = 1; }
