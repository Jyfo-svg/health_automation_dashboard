import { useRef, useState, type PointerEvent } from "react";
import { touchFeedback } from "../utils/haptics";

const dayMs = 86400000;
const toDay = (date: string) => Date.parse(date) / dayMs;
const format = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
export default function PeriodSlider({label, first, last, start, end, onChange}: {
  label: string; first: string; last: string; start: string; end: string;
  onChange: (start: string, end: string) => void;
}) {
  const feedback = useRef(touchFeedback()).current;
  const min = toDay(first), max = toDay(last);
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const dates = draft ?? [toDay(start), toDay(end)];
  const handle = useRef<0 | 1 | null>(null);
  const fraction = (n: number) => (n - min) / Math.max(1, max - min) * 100;
  function at(event: PointerEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.round(min + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * (max - min));
  }
  function change(i: number, n: number): [number, number] {
    return i === 0 ? [Math.min(n, dates[1]), dates[1]] : [dates[0], Math.max(n, dates[0])];
  }
  return <div className="period-slider">
    <div><strong>{label}</strong><output>{format(dates[0])} — {format(dates[1])}</output></div>
    <div className="period-track" onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      const n = at(e);
      handle.current = n <= dates[0] || Math.abs(n-dates[0]) < Math.abs(n-dates[1]) ? 0 : 1;
      e.currentTarget.setPointerCapture(e.pointerId);
      const next = change(handle.current, n);
      if (e.pointerType === "touch") feedback.at(next[handle.current]);
      setDraft(next);
    }} onPointerMove={e => {
      if (!e.isPrimary || handle.current === null) return;
      const next = change(handle.current, at(e));
      if (e.pointerType === "touch") feedback.at(next[handle.current]);
      setDraft(next);
    }}
      onPointerCancel={() => { feedback.end(true); handle.current = null; setDraft(null); }}
      onPointerUp={e => {
        if (!e.isPrimary || handle.current === null) return;
        const [a,b] = change(handle.current, at(e));
        feedback.end();
        handle.current = null; setDraft(null); onChange(format(a), format(b));
      }}>
      <span className="period-line"/><span className="period-fill" style={{left:fraction(dates[0])+"%",right:100-fraction(dates[1])+"%"}}/>
      {dates.map((n,i) => <label key={i} className="period-thumb" style={{left:fraction(n)+"%"}}>
        <input aria-label={label + (i ? "结束日期" : "开始日期")} type="range" aria-valuetext={format(n)}
          min={i ? dates[0] : min} max={i ? max : dates[1]} value={n}
          onChange={e => {const [a,b] = change(i, +e.target.value); onChange(format(a),format(b));}}/>
      </label>)}
    </div>
  </div>;
}
