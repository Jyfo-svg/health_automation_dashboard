import { columns, type Daily } from "../src/types/health";
import type { History, HistoryKey } from "../src/types/history";

export const dailyTables = ["daily_sleep", "daily_heart_rate", "daily_activity", "daily_diet"] as const;

export function projectedValue(history: History, field: string) {
  if (field === "total_minutes" && typeof history.sleep_hours === "number")
    return Math.round(history.sleep_hours * 60);
  if (field === "bed_time" || field === "wake_time") {
    const stamp = history[field === "bed_time" ? "bed_at" : "wake_at"];
    return typeof stamp === "string" ? stamp.slice(11, 16) : undefined;
  }
  return history[field as HistoryKey];
}

export function addHistory(day: Daily, history: History) {
  day.history = history;
  day.workouts = day.workouts.filter(w => w.source !== "demo");
  for (const table of dailyTables) {
    if (day[table]?.source === "demo") delete day[table];
    const observed = day[table];
    const row: Record<string, unknown> = { date: day.date, source: "csv", ...observed };
    const filled: string[] = [];
    for (const field of columns[table]) {
      const value = projectedValue(history, field);
      if (row[field] == null && value != null) {
        row[field] = value;
        filled.push(field);
      }
    }
    if (filled.length) {
      if (observed) row.csv_fields = filled;
      Object.assign(day, { [table]: row });
    }
  }
  return day;
}
