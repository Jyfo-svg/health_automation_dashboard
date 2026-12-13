import { useRef, useState, type ReactNode, type PointerEvent } from "react";
import { touchFeedback } from "../utils/haptics";

type Choice = { value: string; label: ReactNode };

export default function SlidingSelector({ label, options, value, onChange }: {
  label: string; options: Choice[]; value: string; onChange: (value: string) => void;
}) {
  const feedback = useRef(touchFeedback()).current;
  const [position, setPosition] = useState<number | null>(null);
  const gesture = useRef<{ id: number; x: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const index = options.findIndex(option => option.value === value);
  function locate(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(options.length - 1, (event.clientX - rect.left) / rect.width * options.length - 0.5));
  }
  return <div className="slide-selector" role="group" aria-label={label}
    style={{gridTemplateColumns: `repeat(${options.length}, 1fr)`}}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick.current = false;
      if (event.pointerType === "touch") feedback.at(Math.round(locate(event)));
      gesture.current = {id: event.pointerId, x: event.clientX, moved: false};
    }}
    onPointerMove={event => {
      const drag = gesture.current;
      if (!drag || drag.id !== event.pointerId || (!drag.moved && Math.abs(event.clientX - drag.x) < 3)) return;
      drag.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      const next=locate(event);
      if (event.pointerType === "touch") feedback.at(Math.round(next));
      setPosition(next);
    }}
    onPointerLeave={() => { if (!gesture.current?.moved) { feedback.end(true); gesture.current = null; } }}
    onPointerUp={event => {
      if (gesture.current?.id !== event.pointerId) return;
      feedback.end();
      if (gesture.current.moved) {
        suppressClick.current = true;
        onChange(options[Math.round(locate(event))].value);
      }
      gesture.current = null;
      setPosition(null);
    }}
    onPointerCancel={() => {feedback.end(true); gesture.current = null; setPosition(null);}}>
    <span aria-hidden="true" className="slide-fill" style={{width: `${100/options.length}%`,
      transform: `translateX(${100*(position ?? index)}%)`, transitionDuration: position === null ? undefined : "0s"}} />
    {options.map((option, i) => <button key={option.value} type="button" aria-pressed={option.value === value}
      className={i === Math.round(position ?? index) ? "lit" : ""}
      onClick={event => {if (!event.detail || !suppressClick.current) onChange(option.value); suppressClick.current = false;}}>
      {option.label}
    </button>)}
  </div>;
}
