import { normalizeWorkoutType, type Daily, type Fields } from "../types/health";
import { grouped, sameSession, type Ride } from "./cycling";
import type { History, HistoryKey } from "../types/history";

const projects = [
  ["户外跑步", "run_count", "run_minutes"],
  ["力量训练", "training_count", "training_minutes"],
  ["羽毛球", "badminton_count", "badminton_minutes"],
  ["篮球", "basketball_count", "basketball_minutes"],
] as const;
export type WorkoutMetric = "minutes" | "energy";
export const workoutTypes: string[] = [...projects.map(([name]) => name), "骑行"];

function numeric(history: History, key: HistoryKey) {
  const value = history[key];
  return typeof value === "number" ? value : null;
}

type WorkoutRow = Fields<"workouts"> & {
  date: string;
  type: string;
  summary: boolean;
  rideId?: string;
  count?: number | null;
};

function remainder(total: number | null, observed: (number | null | undefined)[]) {
  if (total == null) return null;
  let remaining = total;
  for (const value of observed) {
    if (value == null) return null;
    remaining -= value;
  }
  return remaining >= -0.000001 ? Math.max(0, remaining) : null;
}

function healthWorkouts(day: Daily) {
  const history = day.history ?? {};
  const names = new Set(String(history.workout_types ?? "").split(/[、,，;；]/).map(s => normalizeWorkoutType(s.trim())).filter(Boolean));
  for (const [name, count, minutes] of projects) {
    if ((numeric(history, count) ?? 0) > 0 || (numeric(history, minutes) ?? 0) > 0) names.add(name);
  }
  const details = day.workouts.map(w => ({ ...w, date: day.date, type: normalizeWorkoutType(w.type || "未分类"), summary: false }));
  if (!names.size && ((numeric(history, "workout_count") ?? 0) > 0 || (numeric(history, "workout_minutes") ?? 0) > 0)) {
    names.add("未分类");
  }
  const rows: WorkoutRow[] = [...details];
  const minutes = new Map<string, number>();
  for (const type of new Set([...names, ...details.map(w => w.type)])) {
    const observed = details.filter(w => w.type === type);
    const durations = observed.map(w => w.duration_minutes);
    const known = durations.filter((v): v is number => v != null);
    const detailMinutes = known.reduce((sum, n) => sum + n, 0);
    const project = projects.find(([name]) => name === type);
    const onlyType = names.has(type) && names.size === 1;
    const count = (project && numeric(history, project[1])) ?? (onlyType ? numeric(history, "workout_count") : null);
    const total = (project && numeric(history, project[2])) ?? (onlyType ? numeric(history, "workout_minutes") : null);
    // A daily total already includes matching sessions. Keep a separate row only
    // for sessions known to remain, and subtract only fully observed quantities.
    const matched = type === "未分类" && names.has(type) ? details : observed;
    const remaining = count == null ? null : count - matched.length;
    if (names.has(type) && (!matched.length || (remaining ?? 0) > 0)) {
      rows.push({
        date: day.date, type, summary: true, count: remaining,
        duration_minutes: remainder(total, matched.map(w => w.duration_minutes)),
        distance_km: type === "户外跑步" ? remainder(numeric(history, "run_km"), matched.map(w => w.distance_km)) : null,
        kcal: onlyType ? remainder(numeric(history, "workout_kcal"), matched.map(w => w.kcal)) : null,
        max_bpm: onlyType && !matched.length ? numeric(history, "workout_max_bpm") : null,
      });
    }
    if (type === "未分类" && matched.length && names.has(type)) {
      const unassigned = rows.find(w => w.type === type && w.summary)?.duration_minutes;
      if (known.length || unassigned != null) minutes.set(type, detailMinutes + (unassigned ?? 0));
    } else if (known.length || total != null) {
      const fullyCovered = count != null && observed.length >= count && known.length === observed.length;
      minutes.set(type, fullyCovered ? detailMinutes : Math.max(detailMinutes, total ?? 0));
    }
  }
  const energy = new Map<string, number>();
  for (const row of rows) {
    if (row.kcal != null) {
      energy.set(row.type, (energy.get(row.type) ?? 0) + row.kcal);
    }
  }
  return { rows, minutes, energy };
}

// Only the sport tables see the joined rows. Never append rides to Daily or flatten().
export function mergeWorkoutDay(day: Daily, rides: Ride[] = []) {
  const result = healthWorkouts(day);
  if (!rides.length) return result;
  const { rows, minutes, energy } = result;
  const isRide = (name: string) => ["骑行", "户外骑行", "自行车"].includes(name);
  // Unclassified totals cannot safely be attributed on a ride day.
  result.rows = rows.filter(row => {
    if (row.summary && (isRide(row.type) || row.type === "未分类")) return false;
    if (!isRide(row.type)) return true;
    return !rides.some(r => sameSession(row, r));
  });
  for (const totals of [minutes, energy])
    for (const name of totals.keys())
      if (isRide(name) || name === "未分类") totals.delete(name);
  for (const row of result.rows) {
    if (isRide(row.type)) {
      row.type = "骑行";
      if (rides.some(r => !row.start_time || (row.start_time === r.start.slice(0,5) &&
          (row.duration_minutes == null || row.distance_km == null)))) row.kcal = null;
    }
  }
  for (const r of rides) result.rows.push({
    rideId: r.id, date: r.date, start_time: r.start.slice(0,5), type: "骑行", summary: false,
    distance_km: r.km, duration_minutes: r.moving, kcal: r.kcal, avg_bpm: r.hr, max_bpm: r.maxHr,
  });
  for (const row of result.rows) {
    if (row.type !== "骑行" && row.type !== "未分类") continue;
    if (row.duration_minutes != null) minutes.set(row.type,(minutes.get(row.type) ?? 0)+row.duration_minutes);
    if (row.kcal != null && row.type === "骑行") energy.set(row.type,(energy.get(row.type) ?? 0)+row.kcal);
    if (row.type === "未分类") row.kcal = null;
  }
  return result;
}

export function workoutDays(rows: Daily[], timeline: {date:string}[], rides: Ride[]) {
  const health = new Map(rows.map(d => [d.date, d]));
  const start = timeline[0]?.date, end = timeline.at(-1)?.date;
  const visible = end ? rides.filter(r => r.date >= start && r.date <= end) : [];
  const byDate = grouped([...new Map(visible.map(r => [r.id,r])).values()]);
  return new Map(timeline.map(({date}) => [date, mergeWorkoutDay(
    health.get(date) ?? {date, workouts: []}, byDate.get(date)
  )]));
}

export type WorkoutDay = ReturnType<typeof mergeWorkoutDay>;
