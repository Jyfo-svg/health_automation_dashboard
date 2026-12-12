import { Children, isValidElement, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

import { useChoicePosition } from "./useChoicePosition";

type Item = { value: string; text: string; group?: string };
function choices(nodes: ReactNode, group?: string): Item[] {
  return Children.toArray(nodes).flatMap(node => {
    if (!isValidElement<{label?: string; value?: string | number; children?: ReactNode}>(node)) return [];
    const props = node.props;
    if (node.type === "optgroup") return choices(props.children, props.label);
    return [{value: String(props.value), text: Children.toArray(props.children).join(""), group}];
  });
}

export default function DashboardSelect({value, children, onValue, "aria-label": label}: {
  value: string; children: ReactNode; onValue: (value: string) => void; "aria-label": string;
}) {
  const items = choices(children), selected = items.findIndex(item => item.value === value);
  const [open, setOpen] = useState(false), [active, setActive] = useState(selected);
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const id = useId();
  function toggle(show: boolean) {
    if (show) {setActive(selected); menu.current?.showPopover();}
    else menu.current?.hidePopover();
    setOpen(show);
  }
  function pick(index: number) {
    if (items[index]) onValue(items[index].value);
    toggle(false);
    trigger.current?.focus({preventScroll:true});
  }
  useChoicePosition(open, trigger, menu);
  useLayoutEffect(() => {
    if (open) menu.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({block:"nearest"});
  }, [open,active]);
  return <><button ref={trigger} type="button" role="combobox" className="choice-trigger"
    aria-label={label} aria-controls={id} aria-expanded={open} aria-haspopup="listbox"
    aria-activedescendant={open ? id+"-"+active : undefined}
    popoverTarget={id} onClick={e => {e.preventDefault(); toggle(!menu.current?.matches(":popover-open"));}} onKeyDown={e => {
      if (e.key === "Tab") {toggle(false); return;}
      if (e.key === "Escape") {toggle(false); return;}
      if (e.key === "Enter" || e.key === " ") {e.preventDefault(); if (open) pick(active); else toggle(true); return;}
      let next = active;
      if (e.key === "ArrowDown") next = Math.min(items.length-1,(open ? active : selected)+1);
      else if (e.key === "ArrowUp") next = Math.max(0,(open ? active : selected)-1);
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = items.length-1;
      else return;
      e.preventDefault(); if (!open) toggle(true); setActive(next);
    }}>{items[selected]?.text}<ChevronDown aria-hidden="true"/></button>
    <div id={id} ref={menu} popover="auto" role="listbox" aria-label={label}
      className="choice-menu" onToggle={e => setOpen(e.newState === "open")}>
      {items.map((item,i) => <div key={item.value}>
        {item.group && items[i-1]?.group !== item.group && <small>{item.group}</small>}
        <div role="option" data-index={i} id={id+"-"+i} aria-selected={i===selected}
          className={active===i ? "active" : ""} onPointerDown={e => e.preventDefault()}
          onClick={e => {e.preventDefault(); pick(i);}}>{item.text}{i===selected && <Check size={14}/>}</div>
      </div>)}
    </div></>;
}

