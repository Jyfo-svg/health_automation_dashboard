import { Moon, HeartPulse, Footprints, Utensils } from "lucide-react";
import type { EChartsOption, SeriesOption } from "echarts";
import type { Daily } from "../types/health";
import { num, type Point } from "../utils/analytics";
import { EChartBox, colors, grid, xAxis, yAxis } from "./EChartBox";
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
  rows,
}: {
  kind: Domain;
  points: Point[];
  rows: Daily[];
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
  const workouts = rows
      .flatMap((d) => d.workouts.map((w) => ({ ...w, date: d.date })))
      .reverse(),
    share = new Map<string, number>();
  for (const w of workouts)
    if (w.type && w.kcal != null)
      share.set(w.type, (share.get(w.type) ?? 0) + w.kcal);
  const macros = ["carbs_g", "protein_g", "fat_g"] as const;
  const pie =
    kind === "sport"
      ? [...share].map(([name, value]) => ({ name, value }))
      : macros.map((k, i) => ({
          name: ["碳水", "蛋白质", "脂肪"][i],
          value:
            rows.reduce(
              (a, d) =>
                a +
                (macros.every((f) => d.daily_diet?.[f] != null)
                  ? d.daily_diet![k]!
                  : 0),
              0,
            ) * [4, 4, 9][i],
        }));
  const lines: SeriesOption[] =
    kind === "sleep"
      ? [
          ...[
            "deep_minutes",
            "light_minutes",
            "rem_minutes",
            "awake_minutes",
          ].map((k, i) =>
            series(k, ["深睡", "浅睡", "快速眼动", "清醒"][i], "bar", {
              stack: "sleep",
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
            series("avg_bpm", "日均心率", "line", {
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
    legend: { top: 1, textStyle: { color: "#9bacbe" } },
    xAxis: xAxis(points.map((p) => p.date)),
    yAxis: [
      {
        ...yAxis,
        name: { sleep: "分钟", heart: "bpm", sport: "步", diet: "kcal" }[kind],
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
        {["sport", "diet"].includes(kind) && (
          <div className="pie">
            <h3>{kind === "sport" ? "各项目热量占比" : "三大营养素供能比"}</h3>
            {pie.some((p) => p.value > 0) ? (
              <EChartBox
                height={200}
                option={{
                  tooltip: {
                    trigger: "item",
                    formatter: "{b}　{c} kcal ({d}%)",
                  },
                  legend: { bottom: 0, textStyle: { color: "#9bacbe" } },
                  series: [
                    {
                      type: "pie",
                      radius: ["47%", "68%"],
                      label: { show: false },
                      data: pie,
                    },
                  ],
                }}
              />
            ) : (
              <small>暂无完整记录</small>
            )}
          </div>
        )}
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
      {kind === "sport" && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[
                  "日期",
                  "时间",
                  "运动项目",
                  "时长 (分)",
                  "距离 (km)",
                  "消耗 (kcal)",
                  "平均 / 最高心率",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {workouts.map((w) => (
                <tr key={w.date + w.start_time + w.type}>
                  <td>{w.date}</td>
                  <td>{w.start_time}</td>
                  <td>{w.type}</td>
                  <td>{num(w.duration_minutes)}</td>
                  <td>{num(w.distance_km)}</td>
                  <td>{num(w.kcal)}</td>
                  <td>
                    {num(w.avg_bpm)} / {num(w.max_bpm)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!workouts.length && <p>当前区间暂无运动记录</p>}
        </div>
      )}
    </section>
  );
}
