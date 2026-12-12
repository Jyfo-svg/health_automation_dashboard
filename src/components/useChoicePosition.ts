import { useLayoutEffect, type RefObject } from "react";

export function useChoicePosition(
  open: boolean,
  trigger: RefObject<HTMLButtonElement | null>,
  menu: RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    const button = trigger.current, panel = menu.current;
    if (!open || !button || !panel) return;

    function place() {
      if (!button || !panel || !panel.matches(":popover-open")) return;
      const rect = button.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= innerHeight) {
        panel.hidePopover();
        return;
      }
      const below = innerHeight - rect.bottom - 8, above = rect.top - 8;
      const up = below < Math.min(260, panel.scrollHeight) && above > below;
      panel.style.minWidth = rect.width + "px";
      panel.style.maxHeight = Math.min(320, Math.max(40, up ? above : below)) + "px";
      panel.style.left = Math.max(4, Math.min(rect.left, innerWidth - panel.offsetWidth - 4)) + "px";
      panel.style.top = (up ? rect.top - panel.offsetHeight + 1 : rect.bottom - 1) + "px";
      button.dataset.side = panel.dataset.side = up ? "up" : "down";
    }

    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(button);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, trigger, menu]);
}
