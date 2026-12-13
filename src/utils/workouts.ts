import { normalizeWorkoutType, type Daily, type Fields } from "../types/health";
import type { History, HistoryKey } from "../types/history";

const projects = [
  ["户外跑步", "run_count", "run_minutes"],
  ["力量训练", "training_count", "training_minutes"],
  ["羽毛球", "badminton_count", "badminton_minutes"],
  ["篮球", "basketball_count", "basketball_minutes"],
] as const;
export type WorkoutMetric = "minutes" | "energy";
export const workoutTypes: string[] = projects.map(([name]) => name);

function numeric(history: History, key: HistoryKey) {
  const value = history[key];
  return typeof value === "number" ? value : null;
}

type WorkoutRow = Fields<"workouts"> & {
  date: string;
  type: string;
  summary: boolean;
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

export function mergeWorkoutDay(day: Daily) {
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

export type WorkoutDay = ReturnType<typeof mergeWorkoutDay>;
