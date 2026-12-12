import { useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Check } from "lucide-react";
import { catalog, categories, category } from "../utils/metricCatalog";
import { useChoicePosition } from "./useChoicePosition";

export const EMPTY_METRIC = "";

export default function MetricPicker({ label, value, keys, onChange }: {
  label: string; value: string; keys: string[]; onChange: (key: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  useChoicePosition(open, trigger, menu);

  const options = keys.filter(key => category(key) === group);

  return <>
    <button ref={trigger} type="button" className="choice-trigger"
      aria-label={label} aria-expanded={open} aria-haspopup="dialog" aria-controls={id}
      popoverTarget={id} onClick={() => {
        if (!menu.current?.matches(":popover-open")) setGroup(null);
      }}>
      {catalog[value]?.[0] ?? "留空"}<ChevronDown aria-hidden="true" />
    </button>
    <div id={id} ref={menu} popover="auto" className="choice-menu metric-choice"
      role="dialog" aria-label={label + "分类选择"}
      onToggle={event => setOpen(event.newState === "open")}>
      <div className="metric-groups">
        {categories.map(name => <button type="button" key={name}
          aria-pressed={group === name}
          disabled={name !== "饮食" && !keys.some(key => category(key) === name)}
          onClick={() => setGroup(name)}>
          {name}<ChevronRight size={14} aria-hidden="true" />
        </button>)}
        <button type="button" aria-pressed={value === EMPTY_METRIC}
          onClick={() => {
            onChange(EMPTY_METRIC);
            menu.current?.hidePopover();
            trigger.current?.focus({ preventScroll: true });
          }}>
          留空{value === EMPTY_METRIC && <Check size={14} aria-hidden="true" />}
        </button>
      </div>
      {group && <div className="metric-options" aria-label={group + "指标"}>
        {options.map(key => <button type="button" key={key} aria-pressed={key === value}
          onClick={() => {
            onChange(key);
            menu.current?.hidePopover();
            trigger.current?.focus({ preventScroll: true });
          }}>
          {catalog[key]?.[0] ?? "留空"}{key === value && <Check size={14} aria-hidden="true" />}
        </button>)}
      </div>}
    </div>
  </>;
}

