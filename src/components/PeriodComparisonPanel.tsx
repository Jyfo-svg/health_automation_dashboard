import PeriodSlider from "./PeriodSlider";
import DashboardSelect from "./DashboardSelect";
import { useState } from "react";
import { Radar } from "lucide-react";
import { day } from "../types/health";
import {
  metricKeys,
  metrics,
  num,
  compare,
  average,
  type Point,
} from "../utils/analytics";
import { EChartBox, colors } from "./EChartBox";
const range = (n: number, end: Date) => [day(1 - n,end), day(0,end), day(1 - 2 * n,end), day(-n,end)];
export default function PeriodComparisonPanel({ points }: { points: Point[] }) {
  const latest = new Date((points.at(-1)?.date ?? day()) + "T12:00:00");
  const [customDates, D] = useState(range(7, latest)),
    [mode, M] = useState("7");
  const dates = mode === "custom" ? customDates : range(+mode,latest);
  const [a, b] = [0, 2].map((i) =>
    points.filter((p) => p.date >= dates[i] && p.date <= dates[i + 1]),
  );
  const dims = ["深睡充足度", "睡眠评分", "蛋白质达标度", "热量达标度", "静息心肺度", "运动消耗度"];
  const radar = (p: Point[]) =>
    ["deep_pct", "score", "protein_g", "balance_kcal", "resting_bpm", "workout_kcal"].map((k, i) => {
      const n = average(p, k);
      if (n === null) return null;
      const score = i === 4 ? (n > 0 ? 46 / n * 100 : 0) : n / [25, 90, 130, 180, 1, 400][i] * 100;
      return Math.round(Math.min(100, Math.max(0, score)));
    });
  const series = [a, b].flatMap((p, i) => {
    const value = radar(p);
    return value.every((v) => v !== null)
      ? [
          {
            name: "周期 " + (i ? "B" : "A"),
            value: value as number[],
            areaStyle: { opacity: 0.12 },
            itemStyle: { color: colors[i] },
          },
        ]
      : [];
  });
  return (
    <section className="panel" id="compare">
      <header>
        <div className="heading">
          <i>
            <Radar />
          </i>
          <h2>双周期历史对比</h2>
        </div>
        <DashboardSelect
          aria-label="周期预设"
          value={mode}
          onValue={(e) => {
            M(e);
            if (e === "custom") D(dates);
          }}
        >
          {[7, 14, 30].map((n) => (
            <option key={n} value={n}>
              近{n}天 vs 前{n}天
            </option>
          ))}
          <option value="custom">自定义周期</option>
        </DashboardSelect>
      </header>
      <div className="period-pair">
        {[0,2].map(i => <PeriodSlider key={i} label={i ? "周期 B" : "周期 A"}
          first={[points[0]?.date ?? day(), day(-59,latest)].sort()[0]} last={day(0,latest)}
          start={dates[i]} end={dates[i+1]} onChange={(start,end) => {
            const next = [...dates];
            next.splice(i,2,start,end);
            D(next); M("custom");
          }} />)}
      </div>
      {!dates.every(Boolean) || dates[0] > dates[1] || dates[2] > dates[3] ? (
        <p>请检查两个周期的起止日期。</p>
      ) : (
        <div className="compare">
          <div>
            <EChartBox
              height={290}
              label="六维综合体质对比"
              option={{
                legend: { bottom: 0 },
                tooltip: { trigger: "item" },
                radar: {
                  radius: "57%",
                  indicator: dims.map((name) => ({ name, max: 100 })),
                },
                series: [{ type: "radar", data: series }],
              }}
            />
            <small>满分参考：深睡 25% · 睡眠评分 90 · 蛋白质 130g · 热量盈余 180kcal · 静息心率 46bpm（越低越高分）· 运动记录消耗 400kcal</small>
            {series.length < 2 && <small>部分周期缺少完整六维数据</small>}
          </div>
          <div className="cmp-grid">
            {metricKeys
              .filter((k) => ["steps","active_kcal","score","total_minutes","deep_minutes","resting_bpm","exercise","intake_kcal","deficit","protein_g"].includes(k))
              .map((k) => {
                const c = compare(a, b, k),
                  sign = (c.delta ?? 0) * metrics[k][2];
                return (
                  <div key={k}>
                    <small>
                      {metrics[k][0]} · {metrics[k][1]}
                    </small>
                    <p>
                      {num(c.av)} <small>/ {num(c.bv)}</small>
                    </p>
                    <span className={sign > 0 ? "good" : sign < 0 ? "bad" : ""}>
                      Δ {num(c.delta)}　{num(c.pct)}%
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </section>
  );
}

