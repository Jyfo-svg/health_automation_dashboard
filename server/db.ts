import { DatabaseSync } from "node:sqlite";
import { addHistory, dailyTables } from "./history";
import type { History } from "../src/types/history";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import {
  columns,
  defaults,
  normalizeWorkoutType,
  validDate,
  type Daily,
  type Log,
  type Table,
  type Source,
  type Settings,
} from "../src/types/health";
mkdirSync("data", { recursive: true });
export const db = new DatabaseSync(process.env.HEALTH_DB ?? "data/health.db");
db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000");
export const tables = Object.keys(columns) as Table[];
const stringFields = new Set(["start_time", "type", "bed_time", "wake_time"]);
for (const t of tables) {
  const fields = columns[t].map(
    (k) =>
      k +
      " " +
      (stringFields.has(k) ? "TEXT" : "REAL") +
      (t === "workouts" && stringFields.has(k) ? " NOT NULL" : ""),
  );
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${t} (${t === "workouts" ? "id INTEGER PRIMARY KEY, date TEXT NOT NULL" : "date TEXT PRIMARY KEY"}, ${fields}, source TEXT NOT NULL DEFAULT 'adb' CHECK(source IN ('adb','manual','demo')), updated_at TEXT DEFAULT CURRENT_TIMESTAMP ${t === "workouts" ? ", UNIQUE(date,start_time,type)" : ""})`,
  );
  const existing = new Set(
    db
      .prepare(`PRAGMA table_info(${t})`)
      .all()
      .map((row) => String(row.name)),
  );
  for (const field of columns[t]) {
    if (!existing.has(field))
      db.exec(
        `ALTER TABLE ${t} ADD COLUMN ${field} ${stringFields.has(field) ? "TEXT" : "REAL"}`,
      );
  }
}
db.exec(
  "CREATE TABLE IF NOT EXISTS daily_history(date TEXT PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sync_logs(id INTEGER PRIMARY KEY,started_at TEXT NOT NULL,finished_at TEXT,status TEXT NOT NULL,trigger_type TEXT NOT NULL,summary TEXT NOT NULL,details TEXT NOT NULL)",
);
db.exec(`
  CREATE TABLE IF NOT EXISTS strava_rides(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS huawei_sessions(date TEXT, start_time TEXT, type TEXT, payload TEXT NOT NULL,
    PRIMARY KEY(date,start_time,type))
`);
export function saveSession(date:string, session:Daily["workouts"][number]) {
  db.prepare("INSERT OR IGNORE INTO huawei_sessions VALUES(?,?,?,?)")
    .run(date,session.start_time!,session.type!,JSON.stringify(session));
}
export function transaction<T>(fn: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
export function putSetting(k: string, v: unknown) {
  db.prepare(
    "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(k, JSON.stringify(v));
}
export function settings(): Settings {
  return {
    ...defaults,
    ...Object.fromEntries(
      db
        .prepare("SELECT * FROM settings")
        .all()
        .filter((r) => Object.hasOwn(defaults, String(r.key)))
        .map((r) => [r.key, JSON.parse(String(r.value))]),
    ),
  };
}
export function upsert(
  table: Table,
  date: string,
  data: Record<string, unknown>,
  source: Source,
  restoring = false,
) {
  if (
    !tables.includes(table) ||
    !validDate(date) ||
    !data ||
    typeof data !== "object"
  )
    throw Error("日期或记录类型无效");
  const keys = Object.keys(data),
    allowed: readonly string[] = columns[table];
  if (!keys.length || keys.some((k) => !allowed.includes(k)))
    throw Error("请填写有效的记录字段");
  for (const k of keys) {
    const v = data[k];
    if (
      stringFields.has(k)
        ? typeof v !== "string" ||
          (k === "type"
            ? !v.trim() || v.length > 80
            : !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
        : typeof v !== "number" ||
          !Number.isFinite(v) ||
          v < 0 ||
          (k === "score" && v > 100)
    )
      throw Error("字段值无效 " + k);
  }
  if (table === "workouts" && (!data.type || !data.start_time))
    throw Error("运动项目和开始时间必填");
  if (!restoring && table === "workouts" && typeof data.type === "string") {
    data = { ...data, type: normalizeWorkoutType(data.type) };
    if (data.type === "力量训练") {
      db.prepare("UPDATE OR IGNORE workouts SET type = ? WHERE date = ? AND start_time = ? AND type = ?")
        .run("力量训练", date, String(data.start_time), "自由训练");
    }
  }
  const conflict = table === "workouts" ? "date,start_time,type" : "date";
  // A first real observation replaces synthetic fields, including those it did not observe.
  const updates = allowed.map(
    (k) =>
      k +
      "=" +
      (keys.includes(k)
        ? "excluded." + k
        : `CASE WHEN ${table}.source='demo' AND excluded.source!='demo' THEN NULL ELSE ${table}.${k} END`),
  );
  db.prepare(
    `INSERT INTO ${table}(date,${keys},source) VALUES(${Array(keys.length + 2).fill("?")}) ON CONFLICT(${conflict}) DO UPDATE SET ${updates},source=excluded.source,updated_at=CURRENT_TIMESTAMP WHERE excluded.source!='demo' OR ${table}.source='demo'`,
  ).run(date, ...keys.map((k) => data[k] as string | number), source);
}
export function saveHistory(date: string, h: History) {
  db.prepare("INSERT INTO daily_history VALUES(?,?) ON CONFLICT(date) DO UPDATE SET payload=excluded.payload WHERE payload<>excluded.payload").run(date, JSON.stringify(h));
}
export function liveRecords(start: string, end: string): Daily[] {
  const days = new Map<string, Daily>();
  for (const table of tables)
    for (const row of db
      .prepare(
        `SELECT * FROM ${table} WHERE date BETWEEN ? AND ? ORDER BY date${table === "workouts" ? ",start_time" : ""}`,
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
export function records(start: string, end: string): Daily[] {
  const days = new Map(liveRecords(start, end).map(d => [d.date, d]));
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

// Restore missing real observations when a published snapshot reaches a fresh or partial database.
export function restoreSnapshot(days: Daily[]) {
  for (const day of days) {
    if (!validDate(day.date) || !Array.isArray(day.workouts)) throw Error("快照日期或运动列表无效");
    if (day.history) {
      const current = db.prepare("SELECT payload FROM daily_history WHERE date=?").get(day.date);
      saveHistory(day.date, { ...day.history, ...(current ? JSON.parse(String(current.payload)) : {}) });
    }
    for (const table of [...dailyTables, "workouts"] as const) {
      const rows = table === "workouts" ? day.workouts : [day[table]];
      for (const row of rows) {
        if (!row || row.source === "csv" || row.source === "demo") continue;
        if (row.source === "huawei") {
          saveSession(day.date,row);
          continue;
        }
        const values = row as Record<string, unknown>;
        const current = table === "workouts"
          ? db.prepare("SELECT * FROM workouts WHERE date=? AND start_time=? AND type IN (?,?)")
              .get(day.date, String(values.start_time), String(values.type), normalizeWorkoutType(String(values.type)))
          : db.prepare(`SELECT * FROM ${table} WHERE date=?`).get(day.date);
        const fromCsv = new Set("csv_fields" in row ? row.csv_fields : []);
        const data = Object.fromEntries(columns[table].filter(k => !fromCsv.has(k) && values[k] != null &&
          (!current || current.source === "demo" || current[k] == null)).map(k => [k, values[k]]));
        if (Object.keys(data).length) {
          if (table === "workouts") Object.assign(data, {start_time: values.start_time, type: current?.type ?? values.type});
          upsert(table, day.date, data, row.source, true);
          // Preserve original metadata when bootstrapping a new database.
          if (!current && typeof values.updated_at === "string") {
            if (table !== "workouts")
              db.prepare(`UPDATE ${table} SET updated_at=? WHERE date=?`).run(values.updated_at, day.date);
            else {
              const id = Number(values.id);
              db.prepare("UPDATE workouts SET updated_at=? WHERE date=? AND start_time=? AND type=?")
                .run(values.updated_at,day.date,String(values.start_time),String(values.type));
              if (Number.isSafeInteger(id))
                db.prepare("UPDATE OR IGNORE workouts SET id=? WHERE date=? AND start_time=? AND type=?")
                  .run(id,day.date,String(values.start_time),String(values.type));
            }
          }
        }
      }
    }
  }
}
export const snapshotPath = "public/data/health-snapshot.json";
if (!process.env.HEALTH_DB && existsSync(snapshotPath)) {
  transaction(() => {
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    restoreSnapshot(snapshot.records);
    if (snapshot.records.some((d: Daily) => d.history || dailyTables.some(t => d[t] && d[t]?.source !== "demo") || d.workouts.some(w => w.source !== "demo")))
      putSetting("initialized", true);
  });
}
export function clearDemo() {
  for (const t of tables)
    db.prepare(`DELETE FROM ${t} WHERE source='demo'`).run();
}
export function logs() {
  return db
    .prepare("SELECT * FROM sync_logs ORDER BY id DESC LIMIT 25")
    .all() as unknown as Log[];
}
export function hasDemo() {
  return tables.some((t) =>
    db.prepare(`SELECT 1 FROM ${t} WHERE source='demo' LIMIT 1`).get(),
  );
}
