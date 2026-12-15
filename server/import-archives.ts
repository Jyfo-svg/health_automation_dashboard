import { readRecords } from "./readRecords";
import { healthPath, root, cyclingPath } from "./paths";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { validDate, type Daily } from "../src/types/health";
import { grouped, sameSession } from "../src/utils/cycling";
import { flatten } from "../src/utils/analytics";
import { mapping, oneCsv, parseHuawei, readEntries } from "./huawei";
import { parseStrava, publicRide, stravaColumns } from "./strava";
import { dailyTables } from "./history";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    apply: { type: "boolean" },
    web: { type: "string" },
    existing: { type: "string" },
  },
});
const [huawei, strava] = positionals.length === 1 ? [undefined, positionals[0]] : positionals;
if (!strava || positionals.length > 2)
  throw Error(
    "用法 npm run import:archives -- [华为.zip] strava.zip [--web 线上快照] [--existing 旧库] [--apply]",
  );
const path = healthPath();
function readDays(file: string): Daily[] {
  const all: Daily[] = JSON.parse(readFileSync(file, "utf8")).records;
  if (!all.every((d) => validDate(d.date) && Array.isArray(d.workouts))) throw Error("健康快照格式无效");
  return all.filter(
    (d) =>
      d.history ||
      dailyTables.some((k) => d[k] && d[k]?.source !== "demo") ||
      d.workouts.some((w) => w.source !== "demo"),
  );
}
function baselineDays() {
  const db = new DatabaseSync(path,{readOnly:true});
  try { return readRecords(db,"0001-01-01","9999-12-31",false); }
  finally { db.close(); }
}
const repository = baselineDays(), web = values.web ? readDays(values.web) : [];
const baseline = new Map([...web, ...repository].map((d) => [d.date, d]));
function range(dates: Iterable<string>) {
  const a = [...new Set(dates)].sort();
  return { days: a.length, first: a[0], last: a.at(-1) };
}
function existing(db: DatabaseSync) {
  const dates = new Set<string>(),
    ids = new Set<string>();
  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name),
  );
  for (const t of [...dailyTables, "workouts", "daily_history", "huawei_sessions"]) {
    if (!tables.has(t)) continue;
    for (const x of db
      .prepare(
        "SELECT DISTINCT date FROM " +
          t +
          (["daily_history", "huawei_sessions"].includes(t) ? "" : " WHERE source!='demo'"),
      )
      .all())
      dates.add(String(x.date));
  }
  if (tables.has("strava_rides"))
    for (const x of db.prepare("SELECT id FROM strava_rides").all()) ids.add(String(x.id));
  return { dates, ids };
}
function checkFile(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return existing(db);
  } finally {
    db.close();
  }
}
const local = values.existing ? checkFile(values.existing).dates : new Set<string>();
const { days, stats } = huawei
  ? parseHuawei(huawei)
  : {
      days: new Map() as ReturnType<typeof parseHuawei>["days"],
      stats: {},
    };
// Accept the original Strava export or the previously wrapped archive, never DA/csv.
const entries = readEntries(strava, (n) => n === "activities.csv" || n === "strava/activities.csv");
const { rides, ...rideStats } = parseStrava(oneCsv(entries, "activities.csv"));
const snapshotFile = cyclingPath;
const published: { id: string; date: string }[] = existsSync(snapshotFile)
  ? JSON.parse(readFileSync(snapshotFile, "utf8")).rides
  : [];
const publishedIds = new Set(published.map((r) => r.id));
const publishedDates = new Set(published.map((r) => r.date));
const additions = rides.filter((r) => !publishedIds.has(publicRide(r).id));
const dates = grouped(rides);
const comparable: Record<string, { compared: number; matched: number }> = {};
for (const [date, { history }] of days) {
  const old = baseline.get(date);
  if (!old) continue;
  const v = flatten(old).v;
  for (const [k, n] of Object.entries(history)) {
    if (v[k] == null || typeof n !== "number") continue;
    const count = (comparable[k] ??= { compared: 0, matched: 0 });
    count.compared++;
    if (Math.abs(n - v[k]) < 0.001) count.matched++;
  }
}
function plan(state: ReturnType<typeof existing>) {
  const covered = new Set([...baseline.keys(), ...local, ...state.dates]);
  const candidates = [...days].filter(([date]) => !covered.has(date));
  const selected = candidates.filter(([, d]) => Object.keys(d.history).length || d.workouts.length);
  const sessions = selected.flatMap(([date, d]) => d.workouts.map((w) => ({ date, w })));
  const health = range([...covered, ...selected.map(([date]) => date)]);
  const upcoming = rides.filter((r) => !state.ids.has(r.id));
  const before = rides.filter((r) => r.date < health.first);
  const inside = rides.filter((r) => r.date >= health.first && r.date <= (health.last ?? ""));
  const audit = { duplicates: [] as string[], uncertain: [] as string[] };
  const daysToCheck = new Map<string, Pick<Daily, "history" | "workouts">>([...baseline, ...selected]);
  for (const [date, rs] of dates) {
    const d = daysToCheck.get(date);
    if (!d) continue;
    for (const w of d.workouts.filter((w) => w.type?.includes("骑行"))) {
      if (rs.some((r) => sameSession(w, r))) audit.duplicates.push(date);
      else if (!w.start_time || w.duration_minutes == null || w.distance_km == null)
        audit.uncertain.push(date);
    }
    const h = d.history;
    if (
      h &&
      (/骑行/.test(String(h.workout_types)) ||
        (!h.workout_types &&
          (Number(h.workout_count) > d.workouts.length ||
            Number(h.workout_minutes) > 0 ||
            Number(h.workout_kcal) > 0)))
    )
      audit.uncertain.push(date);
  }
  const report = {
    mode: values.apply ? "apply" : "preflight",
    repository: range(repository.map((d) => d.date)),
    web: range(web.map((d) => d.date)),
    existing: range(local),
    database: range(state.dates),
    health,
    huawei: !huawei
      ? undefined
      : {
          ...range(days.keys()),
          candidates: candidates.length,
          overlap: days.size - candidates.length,
          accepted: range(selected.map(([date]) => date)),
          sessions: sessions.length,
          skippedCoveredSessions: [...days]
            .filter(([date]) => covered.has(date))
            .reduce((n, [, d]) => n + d.workouts.length, 0),
          fields: mapping,
          workoutFields: {
            sportType: "4 户外跑步、117 力量训练、106 羽毛球、109 篮球、3 骑行",
            startTime: "毫秒时间戳转北京时间",
            totalTime: "毫秒 / 60000",
            totalDistance: "米 / 1000",
            totalCalories: "cal / 1000",
            heart: "tp=h-r 有效 bpm 样本均值及最大值",
          },
          sessionCounts: Object.fromEntries(
            [...new Set(sessions.map((s) => s.w.type))].map((type) => [
              type,
              sessions.filter((s) => s.w.type === type).length,
            ]),
          ),
          coverage: Object.fromEntries(
            Object.keys(mapping).map((k) => [
              k,
              selected.filter(([, d]) => Object.hasOwn(d.history, k)).length,
            ]),
          ),
          excluded: [
            "运动消耗热量",
            "运动时长",
            "运动步数",
            "运动距离",
            "活动小时数(CSV)",
            "全天消耗",
            "静息消耗",
            "站立小时",
            "未确认类型",
          ],
          comparable,
          ...stats,
        },
    strava: {
      ...rideStats,
      ...range(dates.keys()),
      unique: rides.length,
      nonRides:
        Object.values(rideStats.counts).reduce((a, b) => a + b, 0) - rides.length - rideStats.duplicates,
      newIds: upcoming.length,
      publishedOverlap: rides.length - additions.length,
      publishedAdditions: {
        count: additions.length,
        ...range(additions.map((r) => r.date)),
        onExistingDates: additions.filter((r) => publishedDates.has(r.date)).length,
      },
      existingIds: rides.length - upcoming.length,
      multiple: [...dates.values()].filter((g) => g.length > 1).length,
      before: [before.length, grouped(before).size],
      inside: [inside.length, grouped(inside).size],
      columns: stravaColumns,
      units: "17 米 / 1000，15/16 秒 / 60，18/19 m/s × 3.6，20 米，34 kcal",
      audit,
    },
  };
  return { report, selected, upcoming };
}
if (!values.apply) {
  console.log(
    JSON.stringify(
      plan(checkFile(path)).report,
      null,
      2,
    ),
  );
} else {
  // Avoid db.ts startup writes on a dry run. Recheck coverage inside the write transaction.
  const { db, dbPath, transaction, saveHistory, saveSession, putSetting } = await import("./db");
  if (dbPath !== path) throw Error("数据库路径已变化，已中止导入");
  const report = transaction(() => {
    const state = existing(db);
    const { report, selected, upcoming } = plan(state);
    if (selected.length || upcoming.length)
      writeFileSync(root+"data/backfill-pending", "待本地审核，暂停定时推送\n");
    for (const [date, d] of selected) {
      if (Object.keys(d.history).length) saveHistory(date, d.history);
      for (const w of d.workouts) saveSession(date, w);
    }
    const insert = db.prepare("INSERT INTO strava_rides VALUES(?,?)");
    for (const r of upcoming) insert.run(r.id, JSON.stringify(r));
    if (huawei && (selected.length || baseline.size)) putSetting("initialized", true);
    return report;
  });
  (await import("./exportSnapshot")).exportSnapshot();
  db.close();
  console.log(JSON.stringify(report, null, 2));
}
