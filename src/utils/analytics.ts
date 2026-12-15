import { day, normalizeWorkoutType, type Daily } from "../types/health";
import { nutrition } from "./nutrition";
import { forDashboard, rideType, type WorkoutDay } from "./workouts";
export const metrics = {
  score: ["睡眠得分", "分", 1],
  total_minutes: ["睡眠总时长", "分钟", 1],
  deep_minutes: ["深睡时长", "分钟", 1],
  resting_bpm: ["静息心率", "bpm", -1],
  avg_bpm: ["日均心率", "bpm", -1],
  max_bpm: ["最高心率", "bpm", 0],
  steps: ["每日步数", "步", 1],
  active_kcal: ["活动消耗", "kcal", 1],
  exercise: ["锻炼时长", "分钟", 1],
  intake_kcal: ["饮食摄入", "kcal", 0],
  sleep_hrv: ["睡眠平均 HRV", "毫秒", 0],
  efficiency_pct: ["睡眠效率", "%", 0],
  nap_minutes: ["零星小睡", "分钟", 0],
  hr_samples: ["动态心率采样数", "个", 0],
  run_km: ["户外跑步距离", "公里", 0],
  workout_kcal: ["运动记录消耗", "kcal", 0],
  deficit: ["热量缺口", "kcal", 0],
  protein_g: ["蛋白质摄入", "g", 1],
} as const;
export type Metric = keyof typeof metrics;
export const metricKeys = Object.keys(metrics) as Metric[];
export type Point = { date: string; v: Record<string, number | null> };
export const mean = (ns: number[]) =>
  ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : null;
export const num = (n: number | null | undefined, d = 1) =>
  n == null ? "—" : n.toLocaleString("zh-CN", { maximumFractionDigits: d });
export const oneDecimal = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  useGrouping: false,
}).format;
export function balanceScore(averageBalance: number) {
  return averageBalance > 0 ? 100 : 0;
}
export function withRideMetrics(points: Point[], workouts: Map<string,WorkoutDay>) {
  return points.map(p=>{
    const rides = workouts.get(p.date)?.rows.filter(w=>w.type===rideType);
    if (!rides?.length) return p;
    const sum = (key:"distance_km"|"duration_minutes") => {
      const valid=rides.flatMap(w=>w[key]==null?[]:[w[key]]);
      return valid.length?valid.reduce((a,b)=>a+b,0):null;
    };
    return {date:p.date,v:{...p.v,ride_minutes:sum("duration_minutes"),
      ride_count:rides.some(w=>w.summary&&w.count==null)?null:rides.reduce((n,w)=>n+(w.summary?w.count!:1),0),ride_km:sum("distance_km")}};
  });
}
export function flatten(raw: Daily): Point {
  const d=forDashboard(raw);
  const v: Point["v"] = {};
  for (const [key, value] of Object.entries(d.history ?? {}))
    if (typeof value === "number") v[key] = value;
  for (const row of [
    d.daily_activity,
    d.daily_sleep,
    d.daily_heart_rate,
    d.daily_diet,
  ])
    for (const [k, n] of Object.entries(row ?? {}))
      if (typeof n === "number") v[k] = n;
  const durations = d.workouts.map((w) => w.duration_minutes);
  v.exercise =
    v.workout_minutes ?? (durations.length && durations.every((n) => n != null)
      ? (durations as number[]).reduce((a, b) => a + b, 0)
      : null);
  v.deficit =
    v.total_kcal != null && v.intake_kcal != null
      ? v.total_kcal - v.intake_kcal
      : null;
  const selected = nutrition(d);
  Object.assign(v, selected.values);
  v.deficit = selected.values.balance_kcal == null ? null : -selected.values.balance_kcal;
  const sleepMinutes = v.night_minutes ?? (v.deep_minutes != null && v.light_minutes != null && v.rem_minutes != null ? v.deep_minutes + v.light_minutes + v.rem_minutes : null);
  if (sleepMinutes != null && sleepMinutes > 0) {
    for (const stage of ["deep", "light", "rem"]) {
      const minutes = v[stage + "_minutes"];
      if (minutes != null) v[stage + "_pct"] ??= 100 * minutes / sleepMinutes;
    }
  }
  if (d.workouts.length || v.workout_count === 0) {
    const sum = (rows: Daily["workouts"], key: "duration_minutes" | "kcal" | "distance_km") =>
      rows.every(w => w[key] != null) ? rows.reduce((a,w) => a + w[key]!, 0) : null;
    v.workout_count ??= d.workouts.length;
    v.workout_minutes ??= sum(d.workouts, "duration_minutes");
    v.workout_kcal ??= sum(d.workouts, "kcal");
    v.exercise ??= v.workout_minutes;
    const peaks = d.workouts.flatMap(w => w.max_bpm == null ? [] : [w.max_bpm]);
    if (peaks.length) v.workout_max_bpm ??= Math.max(...peaks);
    for (const [prefix, type] of Object.entries({run:"户外跑步", training:"力量训练"})) {
      const sessions = d.workouts.filter(w => normalizeWorkoutType(w.type ?? "") === type);
      v[prefix + "_count"] ??= sessions.length;
      v[prefix + "_minutes"] ??= sum(sessions, "duration_minutes");
      if (prefix === "run") v.run_km ??= sum(sessions, "distance_km");
    }
  }
  return { date: d.date, v };
}
// Keep gaps on the time axis. Comparisons and means still use observed values only.
export function calendarPoints(points: Point[], start: string, end: string) {
  if (!start || !end || start > end) return [];
  const lookup = new Map(points.map(p => [p.date,p]));
  const result: Point[] = [];
  const cursor = new Date(start+"T12:00:00");
  for (let date = start; date <= end; date = day(0,cursor)) {
    result.push(lookup.get(date) ?? {date,v:{}});
    cursor.setDate(cursor.getDate()+1);
  }
  return result;
}
export function aggregate(points: Point[], grain: string) {
  if (grain === "day") return points;
  const groups = new Map<string, Point[]>();
  for (const p of points) {
    const d = new Date(p.date + "T12:00:00"),
      k =
        grain === "month"
          ? p.date.slice(0, 7)
          : day(-((d.getDay() + 6) % 7), d);
    const g = groups.get(k) ?? [];
    g.push(p);
    groups.set(k, g);
  }
  return [...groups].map(([date, rows]) => ({
    date,
    v: Object.fromEntries(
      [...new Set(rows.flatMap((r) => Object.keys(r.v)))].map((k) => [
        k,
        average(rows, k),
      ]),
    ),
  }));
}
export function average(p: Point[], k: string) {
  return mean(p.flatMap((r) => (r.v[k] != null ? [r.v[k]!] : [])));
}
export function correlation(points: Point[], a: string, b: string) {
  const pairs = points.flatMap((p) =>
    p.v[a] != null && p.v[b] != null ? [[p.v[a]!, p.v[b]!]] : [],
  );
  const n = pairs.length,
    x = mean(pairs.map((p) => p[0])) ?? 0,
    y = mean(pairs.map((p) => p[1])) ?? 0;
  let xx = 0,
    yy = 0,
    xy = 0;
  for (const [i, j] of pairs) {
    xx += (i - x) ** 2;
    yy += (j - y) ** 2;
    xy += (i - x) * (j - y);
  }
  const r =
    n >= 2 && xx * yy > 0
      ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)))
      : null;
  return {
    r,
    n,
    pairs,
    label:
      r == null
        ? "样本不足或指标无波动"
        : Math.abs(r) < 0.2
          ? "线性相关性很弱"
          : (Math.abs(r) >= 0.7
              ? "较强"
              : Math.abs(r) >= 0.4
                ? "中等"
                : "较弱") + (r > 0 ? "正相关" : "负相关"),
  };
}
export function compare(a: Point[], b: Point[], k: string) {
  const av = average(a, k),
    bv = average(b, k),
    delta = av != null && bv != null ? av - bv : null;
  return {
    av,
    bv,
    delta,
    pct:
      delta != null && bv != null && bv !== 0
        ? (delta / Math.abs(bv)) * 100
        : null,
  };
}

