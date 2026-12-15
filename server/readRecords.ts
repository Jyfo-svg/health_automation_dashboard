import type { DatabaseSync } from "node:sqlite";
import { addHistory } from "./history";
import { columns, normalizeWorkoutType, type Daily, type Table } from "../src/types/health";

const tables = Object.keys(columns) as Table[];
export function readLiveRecords(db: DatabaseSync, start: string, end: string, includeDemo = true): Daily[] {
  const days = new Map<string, Daily>();
  for (const table of tables)
    for (const row of db
      .prepare(
        `SELECT * FROM ${table} WHERE date BETWEEN ? AND ? ${includeDemo ? "" : "AND source <> 'demo'"} ORDER BY date${table === "workouts" ? ",start_time" : ""}`,
      )
      .all(start, end)) {
      const date = String(row.date),
        d = days.get(date) ?? ({ date, workouts: [] } as Daily);
      days.set(date, d);
      if (table === "workouts")
        d.workouts.push(row as unknown as Daily["workouts"][number]);
      else Object.assign(d, { [table]: row });
    }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}
export function readRecords(db: DatabaseSync, start: string, end: string, includeDemo = true): Daily[] {
  const days = new Map(readLiveRecords(db, start, end, includeDemo).map(d => [d.date, d]));
  for (const row of db.prepare("SELECT date,payload FROM daily_history WHERE date BETWEEN ? AND ?").all(start,end)) {
    const date = String(row.date);
    days.set(date, addHistory(days.get(date) ?? {date, workouts: []}, JSON.parse(String(row.payload))));
  }
  for (const row of db.prepare("SELECT * FROM huawei_sessions WHERE date BETWEEN ? AND ? ORDER BY start_time").all(start,end)) {
    const date=String(row.date), d=days.get(date) ?? {date,workouts:[]} as Daily;
    if (!d.workouts.some(w=>w.start_time===row.start_time && normalizeWorkoutType(w.type??"")===row.type))
      d.workouts.push(JSON.parse(String(row.payload)));
    days.set(date,d);
  }
  return [...days.values()].sort((a,b) => a.date.localeCompare(b.date));
}
