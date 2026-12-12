import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, Check } from "lucide-react";
import { catalog, categories, category } from "../utils/metricCatalog";

export default function MetricPicker({ label, value, keys, onChange }: {
  label: string; value: string; keys: string[]; onChange: (key: string) => void;
}) {
  const [open, setOpen] = useState(false), [group, setGroup] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null), popupRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState({left: 0, top: 0});
  useEffect(() => {
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !popupRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  return <div className="metric-picker" ref={ref} onKeyDown={e => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector('button')?.focus(); } }}>
    <button type="button" aria-label={label} aria-expanded={open} aria-haspopup="dialog" disabled={!keys.length}
      onClick={() => { const rect = ref.current!.getBoundingClientRect(); setAnchor({left: Math.max(12, Math.min(rect.left, window.innerWidth - 440)), top: rect.bottom + 6}); setOpen(!open); setGroup(null); }}>{catalog[value]?.[0] ?? "暂无可用指标"}<ChevronDown size={16}/></button>
    {open && createPortal(<div ref={popupRef} style={window.innerWidth > 600 ? anchor : undefined} className="metric-popover" role="dialog" aria-label={label + "分类选择"}>
      <div className="metric-groups">{categories.map(name => <button type="button" key={name}
        aria-pressed={group === name} disabled={!keys.some(k => category(k) === name)} onClick={() => setGroup(name)}>{name}<ChevronRight size={14}/></button>)}</div>
      {group && <div className="metric-options" aria-label={group + "指标"}>{keys.filter(k => category(k) === group).map(key => <button type="button"
        key={key} aria-pressed={key === value} onClick={() => { onChange(key); setOpen(false); }}>{catalog[key][0]}{key === value && <Check size={14}/>}</button>)}</div>}
    </div>, document.body)}
  </div>;
}
