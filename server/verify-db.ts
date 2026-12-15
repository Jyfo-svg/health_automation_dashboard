import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { day, columns, type Daily } from "../src/types/health";
import { grouped, type Ride } from "../src/utils/cycling";
import { HealthReader } from "./ai/database";
import { registry } from "./ai/registry";
import { sportDay } from "./ai/sports";
import { cyclingPath, healthPath, snapshotPath } from "./paths";
import { readRecords } from "./readRecords";
import { rideSnapshot } from "./rides";

function ensure(ok: unknown, reason: string) {
  if (!ok) throw Error(reason);
}
export function checkPair(health: any, cycling: any, days: Daily[], rides: Ride[]) {
  ensure(health.schemaVersion===2 && cycling.schemaVersion===1 && health.hasDemo===false &&
    health.generation && health.generation===cycling.generation && health.exportedAt===cycling.exportedAt &&
    Number.isFinite(Date.parse(health.exportedAt)) && Date.parse(health.exportedAt)<=Date.now(),"Invalid snapshot pair");
  ensure(isDeepStrictEqual(health.records,JSON.parse(JSON.stringify(days))) &&
    isDeepStrictEqual(cycling.rides,JSON.parse(JSON.stringify(rides))),"Snapshot differs from database");
}

export function verify() {
  const path=healthPath(), db=new DatabaseSync(path,{readOnly:true}), ai=new HealthReader(path);
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    ensure(db.prepare("pragma integrity_check").get()?.integrity_check==="ok","Database integrity");
    const health=JSON.parse(readFileSync(snapshotPath,"utf8")), cycling=JSON.parse(readFileSync(cyclingPath,"utf8"));
    checkPair(health,cycling,readRecords(db,"0001-01-01","9999-12-31",false),rideSnapshot(db));
    const records = new Map<string,Daily>(health.records.map((d:Daily)=>[d.date,d]));
    const rides = grouped<Ride>(cycling.rides);
    const dates = [...new Set([...records.keys(), ...rides.keys()])].sort();
    const latest=dates.at(-1)!;
    ensure(latest,"No dates");
    const sources: Record<string,number> = {};
    for (const t of Object.keys(columns))
      for (const row of db.prepare("SELECT source,count(*) n FROM "+t+" GROUP BY source").all())
        sources[String(row.source)]=(sources[String(row.source)]??0)+Number(row.n);
    for (const t of ["huawei_sessions","strava_rides","daily_history"])
      sources[t]=Number(db.prepare("SELECT count(*) n FROM "+t).get()?.n);
    const coverage: Record<string,number> = {};
    let complete=0, covered=0, calendar=0;
    for (let start=dates[0];start<=latest;) {
      const end=[latest,day(30,new Date(start+"T12:00:00"))].sort()[0];
      const result=registry.get_daily_summary.execute(ai,{startDate:start,endDate:end});
      for (const {date,metrics} of result.data) {
        const d=records.get(date) ?? {date,workouts:[]} as Daily;
        const sport=sportDay(d,rides.get(date)??[]).metrics;
        const expected={total_minutes:d.daily_sleep?.total_minutes,resting_bpm:d.daily_heart_rate?.resting_bpm,
          steps:d.daily_activity?.steps,active_kcal:d.daily_activity?.active_kcal,intake_kcal:d.daily_diet?.intake_kcal,
          protein_g:d.daily_diet?.protein_g,workout_count:sport.workout_count.value,workout_minutes:sport.workout_minutes.value};
        let n=0;
        for(const [k,v] of Object.entries(expected)){
          ensure(metrics[k].value===(v??null),date+" mismatch "+k);
          coverage[k]=(coverage[k]??0)+Number(v!=null);
          if(v!=null)n++;
        }
        calendar++;
        if(n)covered++;
        if(n===8)complete++;
      }
      start=day(1,new Date(end+"T12:00:00"));
    }
    for(const n of [1,7,30]){
      const args=n===1?{date:latest}:{startDate:day(1-n,new Date(latest+"T12:00:00")),endDate:latest};
      const rows=registry.get_daily_summary.execute(ai,args).data;
      ensure(rows.length===n && rows.at(-1)?.date===latest,"Wrong range");
    }
    console.log({latest,sources,calendar,dates:dates.length,covered,complete,coverage,exportedAt:health.exportedAt,generation:health.generation});
  } finally { db.close(); ai.close(); }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) verify();
