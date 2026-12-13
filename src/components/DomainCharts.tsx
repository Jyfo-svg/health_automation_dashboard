import { Moon, HeartPulse, Footprints, Utensils } from "lucide-react";
import type { EChartsOption, SeriesOption } from "echarts";
import type { Daily } from "../types/health";
import { num, type Point } from "../utils/analytics";
import { EChartBox, colors, grid, xAxis, yAxis } from "./EChartBox";
import WorkoutHistory from "./WorkoutHistory";
import MacroTrend from "./MacroTrend";
import { MacroShare, WorkoutShare } from "./DomainShares";
import type { Ride } from "../utils/cycling";
import { workoutDays } from "../utils/workouts";
export const domains = {
  sleep: ["睡眠结构", Moon],
  heart: ["心率区间", HeartPulse],
  sport: ["运动消耗与明细", Footprints],
  diet: ["饮食与营养平衡", Utensils],
} as const;
export type Domain = keyof typeof domains;
export default function DomainCharts({
  kind,
  points,
  days,
  rows,
  rides,
}: {
  kind: Domain;
  points: Point[];
  days: Point[];
  rows: Daily[];
  rides: Ride[];
}) {
  const [title, Icon] = domains[kind],
    data = (k: string) => points.map((p) => p.v[k] ?? null);
  const series = (
    k: string,
    name: string,
    type: "line" | "bar",
    extra: object = {},
  ): SeriesOption =>
    ({
      type,
      name,
      data: data(k),
      showSymbol: type === "line",
      barMaxWidth: 22,
      ...extra,
    }) as SeriesOption;
  const workouts = kind === "sport" ? workoutDays(rows, days, rides) : new Map();
  const lines: SeriesOption[] =
    kind === "sleep"
      ? [
          ...[
            "deep_pct",
            "light_pct",
            "rem_pct",
            "awake_count",
          ].map((k, i) =>
            series(k, ["深睡", "浅睡", "快速眼动", "清醒"][i], "bar", {
              stack: i < 3 ? "sleep" : undefined,
              yAxisIndex: i === 3 ? 2 : 0,
              tooltip: { valueFormatter: (value: unknown) => value == null ? "—" : i === 3 ? String(value) + "次" : Number(value).toFixed(1) + " %" },
            }),
          ),
          series("score", "睡眠评分", "line", { yAxisIndex: 1 }),
        ]
      : kind === "heart"
        ? [
            series("min_bpm", "", "bar", {
              stack: "hr",
              itemStyle: { color: "transparent" },
              tooltip: { show: false },
              silent: true,
            }),
            {
              type: "bar",
              name: "心率跨度",
              stack: "hr",
              barMaxWidth: 22,
              itemStyle: { color: "#9576c1" },
              data: points.map((p) =>
                p.v.max_bpm != null && p.v.min_bpm != null
                  ? p.v.max_bpm - p.v.min_bpm
                  : null,
              ),
            },
            series("resting_bpm", "静息心率", "line"),
            series("max_bpm", "最高心率", "line", {
              lineStyle: { type: "dashed" },
            }),
          ]
        : kind === "sport"
          ? [
              series("steps", "步数", "bar"),
              series("active_kcal", "活动热量", "line", { yAxisIndex: 1 }),
            ]
          : [
              series("intake_kcal", "饮食摄入", "line"),
              series("total_kcal", "全天消耗", "line"),
              {
                type: "bar",
                name: "净热量盈亏",
                data: points.map((p) =>
                  p.v.deficit == null
                    ? null
                    : {
                        value: -p.v.deficit,
                        itemStyle: {
                          color: p.v.deficit > 0 ? colors[0] : colors[3],
                        },
                      },
                ),
              },
            ];
  const option: EChartsOption = {
    grid: { ...grid, top: 55 },
    tooltip: { trigger: "axis" },
    legend: { top: 1 },
    xAxis: xAxis(points.map((p) => p.date)),
    yAxis: [
      {
        ...yAxis,
        ...(kind === "sleep" ? { max: 100 } : {}),
        name: { sleep: "%", heart: "bpm", sport: "步", diet: "kcal" }[kind],
      },
      ...(["sleep", "sport"].includes(kind)
        ? [
            {
              ...yAxis,
              name: kind === "sleep" ? "分" : "kcal",
              splitLine: { show: false },
            },
          ]
        : []),
      ...(kind === "sleep" ? [{...yAxis, name:"次", position:"right" as const, offset:36, minInterval:1, splitLine:{show:false}}] : []),
    ],
    series: lines,
  };
  return (
    <section id={kind} className="panel">
      <header>
        <div className="heading">
          <i>
            <Icon />
          </i>
          <h2>{title}</h2>
        </div>
      </header>
      <div className={["sport", "diet"].includes(kind) ? "pie-row" : ""}>
        <EChartBox option={option} label={title} />
        {kind === "sport" && <WorkoutShare daily={workouts} />}
        {kind === "diet" && <MacroShare days={days} />}
      </div>
      {kind === "sleep" &&
        rows.some((row) => row.daily_sleep?.awake_count != null) && (
          <p>
            最近记录清醒次数{" "}
            {num(
              rows.filter((row) => row.daily_sleep?.awake_count != null).at(-1)
                ?.daily_sleep?.awake_count,
              0,
            )}{" "}
            次
          </p>
        )}
      {kind === "sport" && <WorkoutHistory days={days} daily={workouts} />}
      {kind === "diet" && <MacroTrend days={days} />}
    </section>
  );
}

