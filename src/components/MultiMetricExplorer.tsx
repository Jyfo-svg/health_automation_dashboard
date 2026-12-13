import SlidingSelector from "./SlidingSelector";
import MetricPicker, { EMPTY_METRIC } from "./MetricPicker";
import { catalog as metrics, availableMetrics } from "../utils/metricCatalog";
import { useState } from "react";
import {
  ChartNoAxesCombined,
  ChartScatter,
  ChartColumn,
  Activity,
} from "lucide-react";
import {
  correlation,
  num,
  type Point,
} from "../utils/analytics";
import { EChartBox, grid, xAxis, yAxis, colors } from "./EChartBox";
const formatValue = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? (Number.isInteger(value) ? String(value) : value.toFixed(1))
    : "—";

export default function MultiMetricExplorer({ points, availability }: { points: Point[]; availability: Point[] }) {
  const [selectedA, A] = useState("steps"),
    [selectedB, B] = useState("active_kcal"),
    [scatter, S] = useState(false),
    [bar, T] = useState(true);
  const keys = availableMetrics(availability);
  const a = selectedA === EMPTY_METRIC || keys.includes(selectedA) ? selectedA : keys[0] ?? EMPTY_METRIC;
  const b = selectedB === EMPTY_METRIC || keys.includes(selectedB) ? selectedB : keys[1] ?? keys[0] ?? EMPTY_METRIC;
  const left = metrics[a], right = metrics[b];
  const c = correlation(points, a, b),
    select = (label: string, k: string, set: (m: string) => void) => (
      <MetricPicker label={label} value={k} keys={keys} onChange={set}/>
    );
  return (
    <section className="panel" id="explore">
      <header>
        <div className="heading">
          <i>
            <ChartNoAxesCombined />
          </i>
          <h2>多指标关联分析</h2>
        </div>
        <SlidingSelector label="图表视图" value={scatter ? "scatter" : "trend"}
          options={[{value:"trend", label:<><Activity/>趋势</>}, {value:"scatter", label:<><ChartScatter/>散点</>}]}
          onChange={value => S(value === "scatter")} />
      </header>
      <div className="plot-tools">
        <label>
          <b className="dot" />
          左轴 {select("左轴指标", a, A)}
        </label>
        <label>
          <b className="dot purple" />
          右轴 {select("右轴指标", b, B)}
        </label>
        {!scatter && (
          <button onClick={() => T(!bar)}>
            <ChartColumn />
            {bar ? "柱状" : "折线"}
          </button>
        )}
      </div>
      <EChartBox
        label="双指标关联分析图"
        option={
          scatter
            ? {
                grid,
                tooltip: { trigger: "item" },
                xAxis: { ...yAxis, axisLabel: { formatter: formatValue }, show: Boolean(left), name: left?.[1] },
                yAxis: { ...yAxis, axisLabel: { formatter: formatValue }, show: Boolean(right), name: right?.[1] },
                series: left && right ? [{ type: "scatter", data: c.pairs, symbolSize: 9, tooltip: {
                  formatter(params) {
                    const value = (Array.isArray(params) ? params[0] : params)?.value;
                    if (!Array.isArray(value)) return "";
                    return [left && left[0] + " " + formatValue(value[0]), right && right[0] + " " + formatValue(value[1])].filter(Boolean).join("\n");
                  },
                }}] : [],
              }
            : {
                grid,
                xAxis: xAxis(points.map((p) => p.date)),
                yAxis: [
                  { ...yAxis, axisLabel: { formatter: formatValue }, show: Boolean(left), name: left?.[1], position: "left" },
                  { ...yAxis, axisLabel: { formatter: formatValue }, show: Boolean(right), name: right?.[1], position: "right", splitLine: { show: false } },
                ],
                series: [
                  left && {
                    name: left[0],
                    type: bar ? "bar" as const : "line" as const,
                    barMaxWidth: 15,
                    itemStyle: { borderRadius: [3, 3, 0, 0], color: colors[0] },
                    showSymbol: false,
                    tooltip: { valueFormatter: formatValue },
                    data: points.map((p) => p.v[a] ?? null),
                  },
                  right && {
                    name: right[0],
                    type: "line" as const,
                    smooth: 0.25,
                    yAxisIndex: 1,
                    showSymbol: false,
                    tooltip: { valueFormatter: formatValue },
                    itemStyle: { color: colors[1] },
                    lineStyle: { width: 2.5 },
                    data: points.map((p) => p.v[b] ?? null),
                  },
                ].filter(series => series !== undefined),
              }
        }
      />
      <footer className="insight">
        <span className="dot" />
        皮尔逊相关系数 <strong>r = {num(c.r, 3)}</strong>
        <span>{left && right ? c.label : "请选择两个指标以计算相关性"}</span>
        <small>{c.n} 组有效样本</small>
      </footer>
    </section>
  );
}

