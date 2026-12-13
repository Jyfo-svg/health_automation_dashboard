import DashboardSelect from "./DashboardSelect";
import { useState } from "react";
import type { Point } from "../utils/analytics";
import { workoutTypes, type WorkoutDay, type WorkoutMetric } from "../utils/workouts";
import { colors } from "./EChartBox";
import MetricDonut from "./MetricDonut";

const macroKeys = ["carbs_g", "protein_g", "fat_g"] as const;
const macroNames = ["碳水", "蛋白质", "脂肪"];
const kcalPerGram = [4, 4, 9];

export function MacroShare({ days }: { days: Point[] }) {
  const [energy, setEnergy] = useState(false);
  const complete = days.filter(p => macroKeys.every(key => p.v[key] != null));
  const partial = days.filter(p => (p.v.missing_macro_foods ?? 0) > 0).length;
  const title = energy ? "三大营养素日均供能比" : "三大营养素日均含量比";
  const data = complete.length ? macroKeys.map((key, index) => ({
    name: macroNames[index],
    value: complete.reduce((sum, p) => sum + p.v[key]!, 0) / complete.length
      * (energy ? kcalPerGram[index] : 1),
  })) : [];
  return <div className="pie">
    <h3>{title}</h3>
    <DashboardSelect aria-label="营养素占比指标" value={energy ? "energy" : "grams"}
      onValue={event => setEnergy(event === "energy")}>
      <option value="grams">日均含量 (g)</option>
      <option value="energy">日均供能 (kcal)</option>
    </DashboardSelect>
    <MetricDonut title={title} unit={energy ? "kcal" : "g"} data={data} />
    {partial > 0 && <small>所选区间有 {partial} 天含营养素缺项的食物，按已记录克数计算。</small>}
  </div>;
}

export function WorkoutShare({ daily }: { daily: Map<string, WorkoutDay> }) {
  const [metric, setMetric] = useState<WorkoutMetric>("minutes");
  const [average, setAverage] = useState(true);
  const title = "分项目" + (average ? "平均" : "总") + (metric === "minutes" ? "时长比" : "消耗热量比");
  const totals = new Map<string, { sum: number; count: number }>();
  function add(type: string, amount: number, count: number) {
    const total = totals.get(type) ?? { sum: 0, count: 0 };
    total.sum += amount;
    total.count += count;
    totals.set(type, total);
  }

  for (const day of daily.values()) {
    if (!average) {
      for (const [type, value] of day[metric]) add(type, value, 0);
      continue;
    }
    for (const row of day.rows) {
      const count = row.summary ? row.count : 1;
      const amount = metric === "minutes" ? row.duration_minutes : row.kcal;
      if (count != null && count > 0 && amount != null) add(row.type, amount, count);
    }
  }
  const types = [...new Set([...workoutTypes, ...totals.keys()])];
  const data = types.flatMap((name, index) => {
    const total = totals.get(name);
    if (!total || (average && !total.count)) return [];
    return [{
      name,
      value: average ? total.sum / total.count : total.sum,
      itemStyle: { color: colors[index % colors.length] },
    }];
  });
  return <div className="pie">
    <h3>{title}</h3>
    <div className="workout-share-controls">
      <DashboardSelect aria-label="运动占比指标" value={metric}
        onValue={event => setMetric(event === "minutes" ? "minutes" : "energy")}>
        <option value="minutes">时长 (分钟)</option>
        <option value="energy">消耗热量 (kcal)</option>
      </DashboardSelect>
      <DashboardSelect aria-label="运动占比计算方式" value={average ? "average" : "total"}
        onValue={event => setAverage(event === "average")}>
        <option value="average">按次平均</option>
        <option value="total">区间总量</option>
      </DashboardSelect>
    </div>
    <MetricDonut title={title} unit={metric === "minutes" ? "分钟" : "kcal"} data={data} />
    {metric === "minutes" && totals.has("户外骑行") && <small>Strava 户外骑行按移动时间计算。</small>}
    {average && <small>平均值按该指标有记录且次数已知的训练计算。</small>}
    {metric === "energy" && <small>仅计入可归属到运动项目的热量。</small>}
  </div>;
}
