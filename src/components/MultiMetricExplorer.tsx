import { useState } from "react";
import {
  ChartNoAxesCombined,
  ChartScatter,
  ChartColumn,
  Activity,
} from "lucide-react";
import {
  metricKeys,
  metrics,
  correlation,
  num,
  type Point,
  type Metric,
} from "../utils/analytics";
import { EChartBox, grid, xAxis, yAxis, colors } from "./EChartBox";
export default function MultiMetricExplorer({ points }: { points: Point[] }) {
  const [a, A] = useState<Metric>("steps"),
    [b, B] = useState<Metric>("active_kcal"),
    [scatter, S] = useState(false),
    [bar, T] = useState(true);
  const c = correlation(points, a, b),
    select = (k: Metric, set: (m: Metric) => void) => (
      <select value={k} onChange={(e) => set(e.target.value as Metric)}>
        {metricKeys.map((m) => (
          <option key={m} value={m}>
            {metrics[m][0]}
          </option>
        ))}
      </select>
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
        <div className="seg">
          <button className={!scatter ? "on" : ""} onClick={() => S(false)}>
            <Activity />
            趋势
          </button>
          <button className={scatter ? "on" : ""} onClick={() => S(true)}>
            <ChartScatter />
            散点
          </button>
        </div>
      </header>
      <div className="plot-tools">
        <label>
          <b className="dot" />
          左轴 {select(a, A)}
        </label>
        <label>
          <b className="dot purple" />
          右轴 {select(b, B)}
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
                xAxis: { ...yAxis, name: metrics[a][1] },
                yAxis: { ...yAxis, name: metrics[b][1] },
                series: [{ type: "scatter", data: c.pairs, symbolSize: 9 }],
              }
            : {
                grid,
                xAxis: xAxis(points.map((p) => p.date)),
                yAxis: [
                  { ...yAxis, name: metrics[a][1] },
                  { ...yAxis, name: metrics[b][1], splitLine: { show: false } },
                ],
                series: [
                  {
                    name: metrics[a][0],
                    type: bar ? "bar" : "line",
                    barMaxWidth: 15,
                    itemStyle: { borderRadius: [3, 3, 0, 0], color: colors[0] },
                    showSymbol: false,
                    data: points.map((p) => p.v[a] ?? null),
                  },
                  {
                    name: metrics[b][0],
                    type: "line",
                    smooth: 0.25,
                    yAxisIndex: 1,
                    showSymbol: false,
                    itemStyle: { color: colors[1] },
                    lineStyle: { width: 2.5 },
                    data: points.map((p) => p.v[b] ?? null),
                  },
                ],
              }
        }
      />
      <footer className="insight">
        <span className="dot" />
        皮尔逊相关系数 <strong>r = {num(c.r, 3)}</strong>
        <span>{c.label}</span>
        <small>{c.n} 组有效样本</small>
      </footer>
    </section>
  );
}
