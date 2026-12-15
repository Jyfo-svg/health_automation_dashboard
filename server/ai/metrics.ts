import { nutrition, nutritionKeys } from "../../src/utils/nutrition";
import { type Daily } from "../../src/types/health";
import { coverage, measure, type Measure, type Measures, type Source } from "./types";
import { cyclingStats, rideUnits, sportDay, workoutUnits } from "./sports";
import { grouped } from "../../src/utils/cycling";
import { calendarPoints } from "../../src/utils/analytics";
import type { HealthReader } from "./database";
import type { Range } from "./types";

export const sleepUnits = { total_minutes: "min", night_minutes: "min", deep_minutes: "min", light_minutes: "min",
  rem_minutes: "min", awake_minutes: "min", efficiency_pct: "%" };
export const heartUnits = { resting_bpm: "bpm", avg_bpm: "bpm", min_bpm: "bpm", max_bpm: "bpm", sleep_hrv: "ms", sleep_spo2: "%" };
export const activityUnits = { steps: "步", distance_km: "km", active_minutes: "min", active_kcal: "kcal" };
export const nutritionUnits = { breakfast_kcal:"kcal", lunch_kcal:"kcal", dinner_kcal:"kcal", snack_kcal:"kcal", intake_kcal: "kcal", protein_g: "g", carbs_g: "g", fat_g: "g", total_kcal: "kcal", balance_kcal: "kcal" };
export const units: Record<string,string> = { ...sleepUnits, ...heartUnits, ...activityUnits, ...nutritionUnits, ...workoutUnits, ...rideUnits };

function observed(day: Daily, table: "daily_sleep" | "daily_heart_rate" | "daily_activity" | "daily_diet", key: string) {
  const row = day[table];
  const source = row?.source === "csv" || row?.csv_fields?.includes(key) ? "daily_history" : row?.source;
  const value = row && Object.hasOwn(row, key) ? Reflect.get(row, key) : null;
  return measure(value, units[key] ?? "min", source && source !== "demo" ? [source] : [],
    source === "daily_history" ? "daily_history_projection" : "recorded");
}
function dailyMeasures(day: Daily) {
  const m: Measures = {};
  for (const key of Object.keys(sleepUnits)) m[key] = observed(day, "daily_sleep", key);
  for (const key of Object.keys(heartUnits))
    m[key] = observed(day, key.startsWith("sleep_") ? "daily_sleep" : "daily_heart_rate", key);
  for (const key of Object.keys(activityUnits)) m[key] = observed(day, "daily_activity", key);
  for (const key of Object.keys(nutritionUnits)) m[key] = observed(day, key === "total_kcal" ? "daily_activity" : "daily_diet", key);
  const stages = [m.deep_minutes, m.light_minutes, m.rem_minutes];
  if (m.night_minutes.value == null && stages.every(s => s.value != null)) {
    m.night_minutes = measure(stages.reduce((n,s) => n + s.value!,0),"min",stages.flatMap(s => s.source),"sum_of_night_sleep_stages");
  }
  // Sleep/wake timestamps describe a sleep window. Its length is a proxy
  // for time in bed, so a ratio derived from it remains labelled as estimated.
  if (m.efficiency_pct.value == null && m.night_minutes.value != null) {
    const { bed_at, wake_at } = day.history ?? {};
    const stamp = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(s)
      ? Date.parse(s.replace(" ", "T") + "+08:00") : NaN;
    let inBed = (stamp(wake_at) - stamp(bed_at)) / 60_000;
    let evidence: Source[] = ["daily_history"];
    const sleep = day.daily_sleep;
    if (sleep?.bed_time && sleep.wake_time && (sleep.csv_fields || sleep.source !== "csv")) {
      const minutes = (s: string) => Number(s.slice(0,2)) * 60 + Number(s.slice(3,5));
      inBed = (minutes(sleep.wake_time) - minutes(sleep.bed_time) + 1440) % 1440;
      evidence = ["bed_time", "wake_time"].map(k =>
        sleep.source === "csv" || sleep.csv_fields?.includes(k) ? "daily_history" : sleep.source as Source);
    }
    if (inBed > 0 && inBed <= 1440 && inBed >= m.night_minutes.value) {
      m.efficiency_pct = measure(100 * m.night_minutes.value / inBed, "%", [...evidence, ...m.night_minutes.source],
        "estimated: 100 * night_minutes / recorded_sleep_window_minutes", true);
    }
  }
  if (m.intake_kcal.value != null && m.total_kcal.value != null)
    m.balance_kcal = measure(m.intake_kcal.value - m.total_kcal.value, "kcal",
      [...m.intake_kcal.source, ...m.total_kcal.source], "intake_minus_total_expenditure");
  else m.balance_kcal = measure(day.history?.balance_kcal, "kcal", ["daily_history"], "archived_daily_balance");
  const selected = nutrition(day);
  for (const key of nutritionKeys) {
    const source = selected.sources[key];
    const inputs = key === "balance_kcal" && selected.values.intake_kcal!=null && selected.values.total_kcal!=null
      ? [selected.sources.intake_kcal,selected.sources.total_kcal] : [source];
    m[key] = measure(selected.values[key], units[key], inputs.flatMap(s=>s==="csv"?["daily_history" as const]:s?[s]:[]),
      key === "balance_kcal" ? "intake_minus_total_expenditure" : "selected_observation");
  }
  return m;
}
export function series(reader: HealthReader, range: Range) {
  const { days, rides } = reader.load(range);
  const byDate = new Map(days.map(d => [d.date, d]));
  const byRideDate = grouped(rides);
  return calendarPoints([], range.start, range.end).map(({date}) => {
    const day = byDate.get(date) ?? {date, workouts: []};
    const sports = sportDay(day, byRideDate.get(date) ?? []);
    const metrics: Measures = { ...dailyMeasures(day), ...sports.metrics, ...cyclingStats([sports]).metrics };
    const stamps = [day.daily_sleep, day.daily_heart_rate, day.daily_activity, day.daily_diet, ...day.workouts]
      .flatMap(row => row && "updated_at" in row && typeof row.updated_at === "string" ? [row.updated_at] : []);
    return { date, metrics, sports, nutritionEvidence:nutrition(day).evidence, lastUpdatedAt: stamps.sort().at(-1) ?? null };
  });
}
export type Series = ReturnType<typeof series>;
export function select(metrics: Measures, keys: Record<string,string>): Measures {
  return Object.fromEntries(Object.keys(keys).map(k => [k, metrics[k]]));
}
export function evidence(observations: Measure[][]) {
  const seen = observations.filter(group => group.some(m => m.value != null));
  return { ...coverage(seen.length, observations.length), source: [...new Set(seen.flatMap(group => group.flatMap(m => m.source)))].sort() };
}
