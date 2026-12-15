export type Range = { start: string; end: string };
export type Grain = "day" | "week" | "month";
export type Source = "daily_history" | "manual" | "adb" | "huawei" | "strava";
export type Measure = {
  value: number | null;
  unit: string;
  source: Source[];
  method: string;
  estimated: boolean;
};
export type Measures = Record<string, Measure>;
export type DailyResult = { date: string; metrics: Measures };
export type Session = {
  type: string;
  start: string | null;
  kind: "detail" | "historical_summary";
  source: Source;
  match: "distinct" | "matched" | "possible_duplicate";
  metrics: Measures;
};
export type Aggregate = Measure & ReturnType<typeof coverage>;
export type ToolData = {
  get_daily_summary: (DailyResult & { missingMetrics: string[]; completeness: number; lastUpdatedAt: string | null })[];
  get_sleep_data: DailyResult[];
  get_heart_rate: DailyResult[];
  get_workout_history: (DailyResult & { sessions: Session[] })[];
  get_cycling_stats: { period: string; metrics: Record<string, Aggregate>; possibleDuplicates: number }[];
  get_nutrition: DailyResult[];
  compare_periods: { metric: string; baseline: Range & Aggregate; current: Range & Aggregate; change: Measure; percentChange: Measure }[];
  get_health_trends: { period: string; metric: string; statistic: Aggregate; changeFromPrevious: Measure }[];
};
export type Name = keyof ToolData;
export type Result<N extends Name = Name> = {
  success: true;
  tool: N;
  dateRange: Range;
  data: ToolData[N];
  metadata: {
    sampleCount: number; missingCount: number; coverageRate: number; missingRate: number;
    source: Source[]; method: string; schemaVersion: string;
    nutritionEvidence?: import("../../src/utils/nutrition").NutritionEvidence[];
  };
};
export class ToolError extends Error {
  constructor(readonly code: "invalid_arguments" | "unknown_tool" | "database_error" | "call_limit") {
    super(code);
  }
}
export function sources(values: Source[]): Source[] {
  return [...new Set(values)].sort();
}
export function measure(value: unknown, unit: string, source: Source[], method: string, estimated = false): Measure {
  return typeof value === "number" && Number.isFinite(value)
    ? { value, unit, source: sources(source), method, estimated }
    : { value: null, unit, source: [], method: "missing", estimated: false };
}
export function coverage(sampleCount: number, total: number) {
  const missingCount = total - sampleCount;
  return { sampleCount, missingCount, coverageRate: total ? sampleCount / total : 0, missingRate: total ? missingCount / total : 0 };
}
