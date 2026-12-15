import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { healthPath, snapshotPath, cyclingPath } from "./paths";
import { readRecords } from "./readRecords";
import { rideSnapshot } from "./rides";

export function exportSnapshot() {
  const db = new DatabaseSync(healthPath(), {readOnly:true});
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    const records = readRecords(db,"0001-01-01","9999-12-31",false);
    const rides = rideSnapshot(db);
    const stamp = { exportedAt:new Date().toISOString(), generation:randomUUID() };
    mkdirSync(dirname(snapshotPath),{recursive:true});
    function stage(path:string, header:object, key:string, items:unknown[]) {
      const tmp = path+"."+stamp.generation+".tmp";
      const prefix = JSON.stringify({...header,...stamp}).slice(0,-1);
      writeFileSync(tmp,prefix+',"'+key+'":[\n'+items.map(x=>JSON.stringify(x)).join(",\n")+"\n]}\n",{flag:"wx"});
      return tmp;
    }
    const a = stage(snapshotPath,{schemaVersion:2,hasDemo:false},"records",records);
    const b = stage(cyclingPath,{schemaVersion:1},"rides",rides);
    renameSync(b,cyclingPath);
    renameSync(a,snapshotPath);
    return {outPath:snapshotPath,count:records.length,...stamp};
  } finally { db.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log("已在本机导出快照",exportSnapshot());
