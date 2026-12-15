import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { columns, normalizeWorkoutType, validDate, type Table } from "../src/types/health";

type Row = Record<string, SQLOutputValue>;
function check(db: DatabaseSync) {
  const rows = db.prepare("pragma integrity_check").all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok") throw Error("SQLite integrity_check failed");
}
function key(table: Table, row: Row) {
  if (!validDate(row.date)) throw Error("Invalid business date");
  if (table !== "workouts") return row.date;
  if (!row.start_time || !row.type) throw Error("Missing workout key");
  return JSON.stringify([row.date,row.start_time,normalizeWorkoutType(String(row.type))]);
}

export function mergeAdb(target: string, source: string, apply = false) {
  if (![source,target].every(isAbsolute) || realpathSync(source) === realpathSync(target))
    throw Error("Expected two distinct existing absolute paths");
  const src = new DatabaseSync(source,{readOnly:true});
  const dst = new DatabaseSync(target);
  try {
    src.exec("BEGIN");
    dst.exec("BEGIN IMMEDIATE");
    check(src); check(dst);
    const counts: Record<string, number> = {};
    const dates = new Set<string>();
    let common = 0;
    for (const table of Object.keys(columns) as Table[]) {
      const fields = ["date", ...columns[table], "source", "updated_at"];
      const select = "SELECT "+fields.join(",")+" FROM "+table;
      const byKey = new Map<string,Row>();
      for (const row of dst.prepare(select).all()) {
        const k = key(table,row);
        if (byKey.has(k)) throw Error("Duplicate target key in "+table);
        byKey.set(k,row);
      }
      const insert = dst.prepare("INSERT INTO "+table+" ("+fields.join(",")+") VALUES ("+fields.map(()=>"?").join(",")+")");
      counts[table] = 0;
      for (const row of src.prepare(select+" WHERE source='adb'").all()) {
        const k = key(table,row), before = byKey.get(k);
        if (before) {
          if (fields.some(f => f !== "updated_at" && f !== "type" && before[f] !== row[f]))
            throw Error("Conflicting observation in "+table+" on "+row.date);
          common++;
          continue;
        }
        insert.run(...fields.map(f=>row[f]));
        byKey.set(k,row);
        counts[table]++;
        dates.add(String(row.date));
      }
    }
    check(dst);
    dst.exec(apply ? "COMMIT" : "ROLLBACK");
    return {apply, counts, common, dates:[...dates].sort()};
  } finally {
    dst.close(); src.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, ,target,source,mode] = process.argv;
  console.log(mergeAdb(target,source,mode === "--apply"));
}
