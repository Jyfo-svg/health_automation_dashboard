import type { Point } from "../utils/analytics";
import { EChartBox, grid, xAxis, yAxis } from "./EChartBox";

const macros = [["carbs_g", "碳水化合物"], ["protein_g", "蛋白质"], ["fat_g", "脂肪"]] as const;

export default function MacroTrend({ days }: { days: Point[] }) {
  const zoom = days.length > 45;
  return <>
    <h3>每日三大营养素摄入趋势</h3>
    <EChartBox label="每日三大营养素摄入趋势" option={{
      grid: { ...grid, left: 40, right: 14, top: 55, bottom: zoom ? 58 : 34 },
      legend: { top: 1, textStyle: { color: "#9bacbe" } },
      xAxis: xAxis(days.map(p => p.date)), yAxis: { ...yAxis, name: "g" },
      dataZoom: zoom ? [{ type: "slider", height: 16, bottom: 4, showDetail: false }] : [],
      tooltip: {
        trigger: "axis", triggerOn: "mousemove|click", confine: true,
        formatter(params) {
          const point = days[(Array.isArray(params) ? params[0] : params)?.dataIndex];
          if (!point) return "";
          const lines = macros.map(([key, name]) => {
            const grams = point.v[key];
            return name + "　" + (grams == null ? "—" : grams.toFixed(1) + " g");
          });
          if ((point.v.missing_macro_foods ?? 0) > 0) lines.push("部分食物缺少营养素数据");
          return [point.date, ...lines].join("<br/>");
        },
      },
      series: macros.map(([key, name]) => ({
        type: "line", name, connectNulls: false, symbolSize: 4,
        data: days.map(p => p.v[key] ?? null),
      })),
    }} />
  </>;
}
