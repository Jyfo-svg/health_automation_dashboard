import { normalizeWorkoutType, type Daily, type Fields } from "../types/health";
import { grouped, sameSession, type Ride } from "./cycling";
import type { History, HistoryKey } from "../types/history";

const projects = [
  ["户外跑步", "run_count", "run_minutes"],
  ["力量训练", "training_count", "training_minutes"],
] as const;
export type WorkoutMetric = "minutes" | "energy";
export const rideType = "户外骑行";
export const workoutTypes: string[] = [...projects.map(([name]) => name), rideType];
export const retiredMetric = (key:string) => /^(badminton|basketball)_/.test(key);
export function projectName(name:string) {
  if (name === "跑步") return "户外跑步";
  if (name === "骑行" || name === "自行车") return rideType;
  return normalizeWorkoutType(name);
}

// Preserve the source records. Never assign a mixed day's calories to the
// remaining sport when the archive has no session-level attribution.
export function forDashboard(day:Daily):Daily {
  const workouts = day.workouts.map(w=>({...w,type:projectName(w.type??"")}))
    .filter(w=>workoutTypes.includes(w.type));
  if (!day.history) return {...day, workouts};
  const history:History = {...day.history};
  const names = String(history.workout_types??"").split(/[、,，;；]/).map(s=>projectName(s.trim())).filter(Boolean);
  const retained = names.filter(n=>workoutTypes.includes(n));
  let mixed = names.length !== retained.length || workouts.length !== day.workouts.length;
  for (const key of Object.keys(history) as HistoryKey[]) {
    if (!retiredMetric(key)) continue;
    if (Number(history[key])>0) mixed = true;
    delete history[key];
  }
  if (retained.length) history.workout_types=retained.join("、");
  else delete history.workout_types;
  if (mixed) {
    delete history.workout_kcal;
    delete history.workout_max_bpm;
    delete history.workout_count;
    delete history.workout_minutes;
    const remaining = projects.filter(([name,c,m])=>retained.includes(name)||Number(history[c])>0||Number(history[m])>0);
    if (!retained.includes(rideType) && remaining.length) {
      if (remaining.every(([,c])=>history[c]!=null))
        history.workout_count=remaining.reduce((n,[,c])=>n+Number(history[c]),0);
      if (remaining.every(([,,m])=>history[m]!=null))
        history.workout_minutes=remaining.reduce((n,[,,m])=>n+Number(history[m]),0);
    }
  }
  return {...day, workouts, history};
}

function numeric(history: History, key: HistoryKey) {
  const value = history[key];
  return typeof value === "number" ? value : null;
}

type WorkoutRow = Fields<"workouts"> & {
  date: string;
  source?: Daily["workouts"][number]["source"];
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

export function healthWorkouts(day: Daily, sports: readonly (readonly [string, HistoryKey, HistoryKey])[] = projects) {
  const history = day.history ?? {};
  const names = new Set(String(history.workout_types ?? "").split(/[、,，;；]/).map(s => normalizeWorkoutType(s.trim())).filter(Boolean));
  for (const [name, count, minutes] of sports) {
    if ((numeric(history, count) ?? 0) > 0 || (numeric(history, minutes) ?? 0) > 0) names.add(name);
  }
  const details = day.workouts.map(w => ({ ...w, date: day.date, type:w.type!, summary: false }));
  const rows: WorkoutRow[] = [...details];
  const minutes = new Map<string, number>();
  for (const type of new Set([...names, ...details.map(w => w.type)])) {
    const observed = details.filter(w => w.type === type);
    const durations = observed.map(w => w.duration_minutes);
    const known = durations.filter((v): v is number => v != null);
    const detailMinutes = known.reduce((sum, n) => sum + n, 0);
    const project = sports.find(([name]) => name === type);
    const onlyType = names.has(type) && names.size === 1;
    const count = (project && numeric(history, project[1])) ?? (onlyType ? numeric(history, "workout_count") : null);
    const total = (project && numeric(history, project[2])) ?? (onlyType ? numeric(history, "workout_minutes") : null);
    // A daily total already includes matching sessions. Keep a separate row only
    // for sessions known to remain, and subtract only fully observed quantities.
    const matched = observed;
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
    if (known.length || total != null) {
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

// Join after health analysis, so Strava never contributes to daily energy or diet.
export function mergeWorkoutDay(day: Daily, rides: Ride[] = []) {
  const result = healthWorkouts(forDashboard(day));
  if (!rides.length) return result;
  const { rows, minutes, energy } = result;
  result.rows = rows.filter(row => row.type !== rideType ||
    (!row.summary && !rides.some(r => sameSession(row, r))));
  minutes.delete(rideType);
  energy.delete(rideType);
  for (const row of result.rows) {
    if (row.type !== rideType) continue;
    if (rides.some(r => !row.start_time || (row.start_time === r.start.slice(0,5) &&
        (row.duration_minutes == null || row.distance_km == null)))) row.kcal = null;
  }
  for (const r of rides) result.rows.push({
    rideId: r.id, date: r.date, start_time: r.start.slice(0,5), type: rideType, summary: false,
    distance_km: r.km, duration_minutes: r.moving, kcal: r.kcal, avg_bpm: r.hr, max_bpm: r.maxHr,
  });
  for (const row of result.rows) {
    if (row.type !== rideType) continue;
    if (row.duration_minutes != null) minutes.set(row.type,(minutes.get(row.type) ?? 0)+row.duration_minutes);
    if (row.kcal != null) energy.set(row.type,(energy.get(row.type) ?? 0)+row.kcal);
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
