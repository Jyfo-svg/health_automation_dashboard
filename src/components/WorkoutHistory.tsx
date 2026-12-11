import { useState } from "react";
import type { Daily } from "../types/health";
import { num, type Point } from "../utils/analytics";
import { mergeWorkoutDay, workoutTypes } from "../utils/workouts";
import { EChartBox, grid, xAxis, yAxis } from "./EChartBox";

export default function WorkoutHistory({ days, rows }: { days: Point[]; rows: Daily[] }) {
  const [page, setPage] = useState(1);
  const daily = new Map(rows.map(day => [day.date, mergeWorkoutDay(day)]));
  const records = [...daily.values()].flatMap(day => day.rows).sort((a, b) =>
    b.date.localeCompare(a.date) || (b.start_time ?? "").localeCompare(a.start_time ?? ""));
  const types = [...new Set([...workoutTypes, ...records.map(w => w.type)])];
  const pages = Math.max(1, Math.ceil(records.length / 10));
  const current = Math.min(page, pages);
  return <>
    <h3>每日运动汇总 · 分项目时长</h3>
    <EChartBox label="分项目运动时长趋势" option={{
      grid: { ...grid, top: 52 }, legend: { type: "scroll", textStyle: { color: "#9bacbe" } },
      xAxis: xAxis(days.map(p => p.date)), yAxis: { ...yAxis, name: "分钟" },
      series: types.map(name => ({
        name, type: "bar", stack: "minutes", barMaxWidth: 22,
        data: days.map(p => daily.get(p.date)?.minutes.get(name) ?? null),
      })),
    }} />
    <div className="table-wrap workout-table">
      <table>
        <thead><tr>{["日期", "时间", "运动项目", "时长 (分)", "距离 (km)", "消耗 (kcal)", "平均 / 最高心率"].map(t => <th key={t}>{t}</th>)}</tr></thead>
        <tbody>{records.slice((current - 1) * 10, current * 10).map(w => (
          <tr key={JSON.stringify([w.date, w.type, w.start_time, w.summary])}>
            <td>{w.date}</td><td>{w.start_time ?? "—"}</td>
            <td>{w.type}{w.summary && <small>历史汇总{w.count != null && ` · ${w.count} 次`}</small>}</td>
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
