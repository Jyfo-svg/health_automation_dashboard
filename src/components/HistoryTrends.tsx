import DashboardSelect from "./DashboardSelect";
import { useState } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { historyColumns } from "../types/history";
import { average, num, type Point } from "../utils/analytics";
import { EChartBox, grid, xAxis, yAxis } from "./EChartBox";

const trendLabels = { ...historyColumns, breathing_quality: "睡眠呼吸质量（分）" };
type HistoryKey = keyof typeof trendLabels;
const groups: Record<string, HistoryKey[]> = {
  睡眠: ["breathing_quality","sleep_hrv","sleep_spo2","sleep_resp","sleep_bpm","efficiency_pct","latency_minutes","continuity_score","night_minutes","nap_minutes","deep_pct","light_pct","rem_pct","awake_count"],
  心率与活动: ["hr_samples","avg_bpm","ring_kcal","moderate_minutes","activity_hours"],
  运动: ["workout_count","workout_minutes","workout_kcal","workout_max_bpm","run_count","run_minutes","run_km","training_count","training_minutes","badminton_count","badminton_minutes","basketball_count","basketball_minutes"],
  饮食: ["balance_kcal","resting_kcal","meals","foods","missing_macro_foods"],
};
export default function HistoryTrends({ chart, days }: {chart:Point[]; days:Point[]}) {
  const [metric, select] = useState<HistoryKey>("sleep_hrv");
  const label = trendLabels[metric], [name, unit] = label.slice(0,-1).split("（");
  const values = days.flatMap(p => p.v[metric] == null ? [] : [p.v[metric]!]);
  const bar = metric.endsWith("_count") || ["hr_samples","foods","meals","missing_macro_foods"].includes(metric);
  return <section className="panel" id="history">
    <header><div className="heading"><i><ChartNoAxesCombined /></i><h2>历史指标趋势</h2></div>
      <DashboardSelect aria-label="历史趋势指标" value={metric} onValue={e => select(e as HistoryKey)}>
        {Object.entries(groups).map(([group,keys]) => <optgroup key={group} label={group}>
          {keys.map(k => <option key={k} value={k}>{trendLabels[k]}</option>)}
        </optgroup>)}
      </DashboardSelect>
    </header>
    {values.length ? <EChartBox label={label+"趋势"} option={{
      grid: {...grid,bottom:chart.length > 45 ? 58 : 34},
      xAxis:xAxis(chart.map(p => p.date)), yAxis:{...yAxis,name:unit,scale:!bar},
      dataZoom: chart.length > 45 ? [{type:"slider",height:16,bottom:4,showDetail:false}] : [],
      series:[{name,type:bar ? "bar" : "line",showSymbol:chart.length < 40,barMaxWidth:18,
        data:chart.map(p => p.v[metric] ?? null)}],
    }}/> : <p>当前区间没有{name}观测。</p>}
    <footer className="insight">日均 <strong>{num(average(days,metric),2)} {unit}</strong>
      <span>范围 {values.length ? num(Math.min(...values),2)+" – "+num(Math.max(...values),2) : "—"}</span>
      <small>有效 {values.length} / {days.length} 天</small></footer>
  </section>;
}
