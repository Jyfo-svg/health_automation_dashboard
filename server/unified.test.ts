import test, { after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync, backup } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, realpathSync, mkdtempSync, rmSync } from "node:fs";
import { acquireDevice } from "./scheduler";
import { healthPath } from "./paths";
import { mergeAdb } from "./merge-adb";
import { checkPair } from "./verify-db";
import { HealthReader } from "./ai/database";
import { registry } from "./ai/registry";

const dir=mkdtempSync(join(tmpdir(),"unified-"));
const target=join(dir,"a.db"),source=join(dir,"b.db");
process.env.HEALTH_TEST_DB="1";
process.env.HEALTH_DB=":memory:";
const {db}=await import("./db");
await backup(db,target);
await backup(db,source);
db.close();
after(()=>rmSync(dir,{recursive:true,force:true}));
test("absolute existing database only, independent of cwd",()=>{
  const cwd=process.cwd();
  try {
    process.chdir(dir);
    for(const p of ["relative.db",join(dir,"absent.db")]){
      process.env.HEALTH_DB=p;
      assert.throws(healthPath);
      assert(!existsSync(p));
    }
    process.env.HEALTH_DB=target;
    assert.equal(healthPath(),realpathSync(target));
    process.env.HEALTH_TEST_DB="0";
    process.env.HEALTH_DB=":memory:";
    assert.throws(healthPath);
  } finally { process.chdir(cwd); }
});
test("mapped insert, zero, null, alias, live reader, repeat and conflict rollback",()=>{
  const a=new DatabaseSync(target), b=new DatabaseSync(source), ai=new HealthReader(target);
  try {
    a.exec("INSERT INTO workouts(date,start_time,type) VALUES ('2025-01-01','12:00','力量训练')");
    b.exec(`INSERT INTO workouts(id,date,start_time,type) VALUES (90,'2025-01-01','12:00','自由训练');
      ALTER TABLE daily_activity RENAME TO old;
      CREATE TABLE daily_activity AS SELECT source,active_kcal,steps,date,distance_km,total_kcal,active_minutes,standing_hours,moderate_minutes,activity_hours,ring_kcal,updated_at FROM old;
      INSERT INTO daily_activity(date,source,steps) VALUES('2025-01-01','adb',0)`);
    const now=()=>registry.get_daily_summary.execute(ai,{date:"2025-01-01"}).data[0].metrics;
    assert.equal(now().steps.value,null);
    assert.equal(mergeAdb(target,source).counts.daily_activity,1);
    assert.equal(now().steps.value,null);
    assert.equal(mergeAdb(target,source,true).counts.workouts,0);
    assert.equal(now().steps.value,0);
    assert.equal(now().active_kcal.value,null);
    assert.equal(mergeAdb(target,source,true).common,2);
    b.exec("INSERT INTO daily_sleep(date,score) VALUES('2025-01-01',0); UPDATE daily_activity SET steps=5");
    assert.throws(()=>mergeAdb(target,source,true),/Conflicting/);
    assert.equal(a.prepare("SELECT count(*) n FROM daily_sleep").get()?.n,0);
    assert.equal(now().steps.value,0);
  } finally { a.close(); b.close(); ai.close(); }
});
test("other process cannot acquire device, restart releases it",()=>{
  function attempt(){
    return spawnSync(process.execPath,["-e",`const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);try{db.exec('BEGIN IMMEDIATE')}catch(e){process.exit(e.errcode===5?5:2)}`,target+".device-lock"]).status;
  }
  const release=acquireDevice(target);
  try { assert.equal(attempt(),5); } finally { release(); }
  assert.equal(attempt(),0);
});
test("reject stale, mixed or altered snapshots",()=>{
  const h={schemaVersion:2,hasDemo:false,generation:"a",exportedAt:new Date().toISOString(),records:[]};
  const c={...h,schemaVersion:1,rides:[]};
  checkPair(h,c,[],[]);
  assert.throws(()=>checkPair(h,{...c,generation:"b"},[],[]));
  assert.throws(()=>checkPair({...h,records:[{}]},c,[],[]));
  assert.throws(()=>checkPair(h,{...c,rides:[{}]},[],[]));
});
