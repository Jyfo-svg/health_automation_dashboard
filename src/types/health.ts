import type { History } from "./history";
export function normalizeWorkoutType(type: string) {
  return type === "自由训练" ? "力量训练" : type;
}

export const columns = {
  daily_sleep: [
    "score",
    "total_minutes",
    "deep_minutes",
    "light_minutes",
    "rem_minutes",
    "awake_minutes",
    "awake_count",
    "bed_time",
    "wake_time",
    "night_minutes", "nap_minutes", "latency_minutes", "efficiency_pct",
    "sleep_hrv", "sleep_resp", "sleep_bpm", "sleep_spo2", "continuity_score", "breathing_quality", "deep_pct", "light_pct", "rem_pct",
  ],
  daily_heart_rate: [
    "resting_bpm",
    "avg_bpm",
    "min_bpm",
    "max_bpm",
    "fat_burn_minutes",
    "cardio_minutes", "hr_samples",
  ],
  daily_activity: [
    "steps",
    "distance_km",
    "active_kcal",
    "total_kcal",
    "active_minutes",
    "standing_hours", "moderate_minutes", "activity_hours", "ring_kcal",
  ],
  workouts: [
    "start_time",
    "type",
    "duration_minutes",
    "distance_km",
    "kcal",
    "avg_bpm",
    "max_bpm",
  ],
  daily_diet: [
    "intake_kcal",
    "target_kcal",
    "carbs_g",
    "protein_g",
    "fat_g",
    "breakfast_kcal",
    "lunch_kcal",
    "dinner_kcal",
    "snack_kcal",
    "water_ml", "resting_kcal", "meals", "foods", "missing_macro_foods",
  ],
} as const;
export type Table = keyof typeof columns;
export type Source = "adb" | "manual" | "demo";
type TextField = "start_time" | "type" | "bed_time" | "wake_time";
export type Fields<T extends Table> = {
  [K in (typeof columns)[T][number]]?:
    (K extends TextField ? string : number) | null;
};
export type Daily = {
  date: string;
  history?: History;
  workouts: (Fields<"workouts"> & { source: Source | "huawei" })[];
} & { [T in Exclude<Table, "workouts">]?: Fields<T> & { source: Source | "csv"; csv_fields?: string[] } };
export const defaults = {
  mumuInstallDir: "",
  adbAddress: "127.0.0.1:16384",
  mumuInstanceIndex: 0,
  autoLaunchEmulator: true,
  autoCloseEmulator: true,
  cronExpression: "0 9,22 * * *",
  cronEnabled: false,
  debugSnapshots: false,
};
export type Settings = typeof defaults;
export type Log = {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: "running" | "error" | "success";
  trigger_type: "manual" | "scheduled";
  summary: string;
  details: string;
};
export function day(offset = 0, base = new Date()) {
  const d = new Date(base);
  d.setDate(d.getDate() + offset);
  return [
    String(d.getFullYear()).padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function validDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T12:00:00");
  return Number.isFinite(+d) && day(0, d) === s;
}
