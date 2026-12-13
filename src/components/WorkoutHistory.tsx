import DashboardSelect from "./DashboardSelect";
import { useState } from "react";
import { num, oneDecimal, type Point } from "../utils/analytics";
import { workoutTypes, type WorkoutDay, type WorkoutMetric } from "../utils/workouts";
import { EChartBox, grid, xAxis, yAxis } from "./EChartBox";

export default function WorkoutHistory({ days, daily }: { days: Point[]; daily: Map<string, WorkoutDay> }) {
  const [metric, setMetric] = useState<WorkoutMetric>("minutes");

  const label = metric === "minutes" ? "时长" : "消耗热量";
  const unit = metric === "minutes" ? "分钟" : "kcal";
  const records = [...daily.values()].flatMap(day => day.rows).sort((a, b) =>
    b.date.localeCompare(a.date) || (b.start_time ?? "").localeCompare(a.start_time ?? ""));
  const types = [...new Set([...workoutTypes, ...records.map(w => w.type)])];
  return <>
    <div className="workout-chart-heading">
      <h3>每日运动汇总 · 分项目{label}</h3>
      <DashboardSelect aria-label="每日运动汇总指标" value={metric}
        onValue={event => setMetric(event === "minutes" ? "minutes" : "energy")}>
        <option value="minutes">时长 (分钟)</option>
        <option value="energy">消耗热量 (kcal)</option>
      </DashboardSelect>
    </div>
    <EChartBox label={`分项目运动${label}趋势`} option={{
      tooltip: {
        trigger: "axis", triggerOn: "mousemove|click", confine: true, renderMode: "richText",
        valueFormatter: value => typeof value === "number" ? `${oneDecimal(value)} ${unit}` : "—",
      },
      grid: { ...grid, top: 52 }, legend: { type: "scroll" },
      xAxis: xAxis(days.map(p => p.date)), yAxis: { ...yAxis, name: unit },
      series: types.map(name => ({
        name, type: "bar", stack: "minutes", barMaxWidth: 22,
        data: days.map(p => daily.get(p.date)?.[metric].get(name) ?? null),
      })),
    }} />
    {metric === "energy" && <small>仅显示可归属到运动项目的热量。</small>}
    <WorkoutTable key={days[0]?.date + "/" + days.at(-1)?.date} records={records} />
  </>;
}

function WorkoutTable({ records }: { records: WorkoutDay["rows"] }) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(records.length / 10));
  const current = Math.min(page, pages);
  return <>
    <div className="table-wrap workout-table">
      <table>
        <thead><tr>{["日期", "时间", "运动项目", "时长 (分)", "距离 (km)", "消耗 (kcal)", "平均 / 最高心率"].map(t => <th key={t}>{t}</th>)}</tr></thead>
        <tbody>{records.slice((current - 1) * 10, current * 10).map(w => (
          <tr key={w.rideId ?? JSON.stringify([w.date, w.type, w.start_time, w.summary])}>
            <td>{w.date}</td><td>{w.start_time ?? "—"}</td>
            <td>{w.type}{w.rideId && <small>Strava · 移动时间</small>}{w.summary && <small>历史汇总{w.count != null && ` · ${w.count} 次`}</small>}</td>
            <td>{num(w.duration_minutes)}</td><td>{num(w.distance_km)}</td><td>{num(w.kcal)}</td>
            <td>{num(w.avg_bpm)} / {num(w.max_bpm)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
    {records.length ? <div className="workout-pages">
      <small aria-live="polite">共 {records.length} 条 · 第 {current} / {pages} 页</small>
      <button disabled={current === 1} onClick={() => setPage(current - 1)}>上一页</button>
      <button disabled={current === pages} onClick={() => setPage(current + 1)}>下一页</button>
    </div> : <p>当前区间暂无运动记录</p>}
  </>;
}
