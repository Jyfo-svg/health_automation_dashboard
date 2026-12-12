import MetricPicker from "./MetricPicker";
import SlidingSelector from "./SlidingSelector";
import { catalog, availableMetrics } from "../utils/metricCatalog";
import { useState } from "react";
import { ChartNoAxesCombined } from "lucide-react";

import { average, num, type Point } from "../utils/analytics";
import { EChartBox, grid, xAxis, yAxis } from "./EChartBox";

export default function HistoryTrends({ chart, days, availability }: {chart:Point[]; days:Point[]; availability:Point[]}) {
  const keys = availableMetrics(availability);
  const [selected, select] = useState("sleep_hrv");
  const metric = keys.includes(selected) ? selected : keys[0] ?? "sleep_hrv";
  const [bar, setBar] = useState(false);
  const [name, unit] = catalog[metric], label = name + "（" + unit + "）";
  const values = days.flatMap(p => p.v[metric] == null ? [] : [p.v[metric]!]);
  return <section className="panel" id="history">
    <header><div className="heading"><i><ChartNoAxesCombined /></i><h2>历史指标趋势</h2></div>
      <MetricPicker label="历史趋势指标" value={metric} keys={keys} onChange={select}/>
      <SlidingSelector label="历史趋势图表类型" value={bar ? "bar" : "line"} options={[{value:"bar",label:"柱状"},{value:"line",label:"折线"}]} onChange={v => setBar(v === "bar")} />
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

