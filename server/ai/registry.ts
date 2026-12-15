import { compare, mean } from "../../src/utils/analytics";
import { grouped } from "../../src/utils/cycling";
import { HealthReader } from "./database";
import { evidence, heartUnits, nutritionUnits, select, series, sleepUnits, units, type Series } from "./metrics";
import { cyclingStats } from "./sports";
import { schemas, validate, type Args, type Schema } from "./validation";
import { measure, ToolError, type Measure, type Name, type Result, type ToolData } from "./types";

function aggregate(rows: Series, key: string) {
  const values = rows.map(d => d.metrics[key]);
  const stats = evidence(values.map(v => [v]));
  return { ...measure(mean(values.flatMap(v => v.value == null ? [] : [v.value])), units[key], stats.source,
    "mean_of_available_daily_values", values.some(v => v.estimated)), ...stats };
}
function output<N extends Name>(name: N, p: Args, data: ToolData[N], samples: Measure[][], method: string): Result<N> {
  return { success: true, tool: name, dateRange: p.range, data,
    metadata: { ...evidence(samples), method, schemaVersion: "health-query/v1" } };
}
function daily<N extends "get_sleep_data" | "get_heart_rate" | "get_nutrition">(name: N, keys: Record<string,string>) {
  return (rows: Series, p: Args) => {
    const data = rows.map(d => ({ date: d.date, metrics: select(d.metrics, keys) }));
    return output(name, p, data, data.map(d => Object.values(d.metrics)), "calendar_days_with_any_requested_metric");
  };
}
type Tool<N extends Name> = {
  name: N; description: string; parameters: Schema; maxDays: number;
  validate: (args: unknown) => Args;
  execute: (reader: HealthReader, args: unknown) => Result<N>;
};
function define<N extends Name>(name: N, description: string, parameters: Schema, maxDays: number,
  run: (rows: Series, p: Args, baseline: Series) => Result<N>): Tool<N> {
  const parse = (input: unknown) => validate(parameters, input, maxDays);
  return { name, description, parameters, maxDays, validate: parse,
    execute(reader, input) {
      const p = parse(input);
      return reader.snapshot(() => {
        const rows=series(reader,p.range), baseline=p.baseline?series(reader,p.baseline):[];
        const result=run(rows,p,baseline);
        result.metadata.nutritionEvidence=[...new Map([...rows,...baseline].map(d=>[d.date,d.nutritionEvidence])).values()]
          .filter(e=>e.correction || e.conflicts.length);
        return result;
      });
    } };
}
export const registry = {
  get_daily_summary: define("get_daily_summary",
    "按北京时间逐日返回核心指标、缺失字段与更新时间。单日传 date，多日一次传 startDate 和 endDate（含首尾，最多31天），两种形式互斥。",
    schemas.day, 31, (rows,p) => {
    const core = ["total_minutes","resting_bpm","steps","active_kcal","intake_kcal","protein_g","workout_count","workout_minutes"];
    const data = rows.map(({ date, metrics, lastUpdatedAt }) => {
      const missingMetrics = core.filter(k => metrics[k].value == null);
      return { date, metrics: {...Object.fromEntries(core.map(k => [k, metrics[k]])),...select(metrics,nutritionUnits)}, missingMetrics,
        completeness: 1 - missingMetrics.length / core.length, lastUpdatedAt };
    });
    return output("get_daily_summary",p,data,data.map(d => Object.values(d.metrics)), "core_field_completeness; latest_available_record_timestamp");
  }),
  get_sleep_data: define("get_sleep_data","每日睡眠时长、分期和效率（最多31天）",schemas.range,31,daily("get_sleep_data",sleepUnits)),
  get_heart_rate: define("get_heart_rate","每日心率及睡眠期间的 HRV 和血氧（最多31天）",schemas.range,31,daily("get_heart_rate",heartUnits)),
  get_nutrition: define("get_nutrition","每日摄入、营养素、总消耗与盈亏（最多31天）",schemas.range,31,daily("get_nutrition",nutritionUnits)),
  get_workout_history: define("get_workout_history","全部项目的运动明细、历史汇总与跨来源匹配状态（最多90天）",schemas.range,90,(rows,p) => {
    const data = rows.map(({date,sports}) => ({ date, metrics:sports.metrics, sessions:sports.sessions }));
    return output("get_workout_history",p,data,data.map(d => [...Object.values(d.metrics), ...d.sessions.flatMap(s => Object.values(s.metrics))]),
      "daily_totals_and_session_evidence; ambiguous_totals_withheld");
  }),
  get_cycling_stats: define("get_cycling_stats","骑行统计，支持按日、周一开始的周、自然月聚合（最多180天）",schemas.cycling,180,(rows,p) => {
    const data = [...grouped(rows,p.grain)].map(([period,days]) => ({ period, ...cyclingStats(days.map(d => d.sports)) }));
    return output("get_cycling_stats",p,data,rows.map(d => [d.metrics.ride_count,...d.sports.cycling.flatMap(e => Object.values(e.session.metrics))]),
      "coverage_by_calendar_day; metric_samples_by_record; observed_sums; see_metric_methods");
  }),
  compare_periods: define("compare_periods","按指标对比两个周期的有效日均值（每段最多400天）",schemas.compare,400,(rows,p,baseline) => {
    const key = p.metric;
    const points = (ds: Series) => ds.map(d => ({ date:d.date, v:{[key]:d.metrics[key].value} }));
    const {delta,pct} = compare(points(rows),points(baseline),key);
    const before = aggregate(baseline,key), after = aggregate(rows,key);
    const source = [...before.source,...after.source];
    const data = [{ metric:key, baseline:{...p.baseline!,...before}, current:{...p.range,...after},
      change:measure(delta,units[key],source,"current_mean_minus_baseline_mean",before.estimated || after.estimated),
      percentChange:measure(pct,"%",source,"100 * change / abs(baseline_mean)",before.estimated || after.estimated) }];
    return output("compare_periods",p,data,[...baseline,...rows].map(d => [d.metrics[key]]),
      "observed_day_means; coverage_per_period; combined_metadata_counts_period_days");
  }),
  get_health_trends: define("get_health_trends","单指标日、周、月有效日均值序列及覆盖率（最多400天）",schemas.trends,400,(rows,p) => {
    let previous: Measure | undefined;
    const data = [...grouped(rows,p.grain)].map(([period,days]) => {
      const statistic = aggregate(days,p.metric);
      const changeFromPrevious = measure(previous?.value != null && statistic.value != null ? statistic.value - previous.value : null,
        statistic.unit,[...statistic.source,...(previous?.source ?? [])],"difference_from_previous_calendar_bucket_mean",
        statistic.estimated || previous?.estimated);
      previous = statistic;
      return { period, metric:p.metric, statistic, changeFromPrevious };
    });
    return output("get_health_trends",p,data,rows.map(d => [d.metrics[p.metric]]),"mean_of_available_daily_values_in_clipped_calendar_buckets");
  }),
} satisfies { [N in Name]: Tool<N> };

export const toolSchemas = Object.values(registry).map(({name,description,parameters}) => ({name,description,parameters}));
export function execute(reader: HealthReader, name: string, args: unknown): Result {
  if (!Object.hasOwn(registry,name)) throw new ToolError("unknown_tool");
  return registry[name as Name].execute(reader,args);
}
