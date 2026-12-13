import { useEffect, useRef } from "react";
import { touchFeedback } from "../utils/haptics";
import { useDarkTheme, useReducedMotion } from "../appearance";
import * as echarts from "echarts/core";
import {
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  RadarChart,
} from "echarts/charts";
import {
  DataZoomComponent,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  RadarComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";
echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  RadarChart,
  DataZoomComponent,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  RadarComponent,
  CanvasRenderer,
]);
export const colors = ["#1aa184", "#9576d1", "#398cbb", "#dc9345", "#d96986"];
export function EChartBox({
  option,
  onCategory,
  height = 250,
  label = "数据图表",
}: {
  option: EChartsOption;
  height?: number;
  onCategory?: (index: number) => void;
  label?: string;
}) {
  const dark = useDarkTheme(), reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null),
    instance = useRef<echarts.EChartsType | null>(null);
  const select = useRef(onCategory);
  select.current = onCategory;
  const touchEnabled = useRef(false);
  const axes = Array.isArray(option.xAxis) ? option.xAxis : [option.xAxis];
  touchEnabled.current = axes.some(axis => axis?.type === "category");
  useEffect(() => {
    const el = ref.current!,
      styles = getComputedStyle(el),
      ink = styles.getPropertyValue("--muted").trim(),
      line = styles.getPropertyValue("--line").trim(),
      soft = styles.getPropertyValue("--soft").trim(),
      surface = styles.getPropertyValue("--surface").trim(),
      axis = { axisLabel: { color: ink }, nameTextStyle: { color: ink }, axisLine: { lineStyle: { color: line } }, splitLine: { lineStyle: { color: line, type: "dashed" } } },
      c = echarts.init(el, {
        color: colors, textStyle: { color: ink, fontFamily: styles.fontFamily },
        categoryAxis: axis, valueAxis: axis, legend: { textStyle: { color: ink } },
        radar: { axisName: { color: ink }, axisLine: { lineStyle: { color: line } },
          splitLine: { lineStyle: { color: line } }, splitArea: { areaStyle: { color: [surface, soft] } } },
      });
    instance.current = c;
    c.getZr().on("click", e => {
      if (!select.current) return;
      const point = [e.offsetX,e.offsetY];
      if (!c.containPixel({gridIndex:0},point)) return;
      const index = c.convertFromPixel({xAxisIndex:0},e.offsetX);
      if (Number.isInteger(index)) select.current(index);
    });
    const feedback = touchFeedback();
    let touchPointer: number | null = null;

    // Use the same category coordinates as the tooltip. ECharts may omit
    // updateAxisPointer events on touch, hidden tooltips and data gaps.
    const updateTouch = (event: PointerEvent) => {
      if (event.pointerId !== touchPointer || !touchEnabled.current) return;
      const rect = el.getBoundingClientRect();
      const x = (event.clientX - rect.left) * el.clientWidth / rect.width;
      const y = (event.clientY - rect.top) * el.clientHeight / rect.height;
      if (c.containPixel({gridIndex:0},[x,y]))
        feedback.at(c.convertFromPixel({xAxisIndex:0},x));
      c.dispatchAction({type:"updateAxisPointer", x, y});
    };
    const startTouch = (event: PointerEvent) => {
      if (!touchEnabled.current || event.pointerType !== "touch" || !event.isPrimary) return;
      touchPointer = event.pointerId;
      feedback.end(true);
      updateTouch(event);
    };
    const endTouch = (event: PointerEvent) => {
      if (event.pointerId !== touchPointer) return;
      feedback.end(event.type === "pointercancel");
      touchPointer = null;
    };
    el.addEventListener("pointerdown", startTouch, true);
    el.addEventListener("pointermove", updateTouch, true);
    el.addEventListener("pointerup", endTouch, true);
    el.addEventListener("pointercancel", endTouch, true);

    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener("pointerdown", startTouch, true);
      el.removeEventListener("pointermove", updateTouch, true);
      el.removeEventListener("pointerup", endTouch, true);
      el.removeEventListener("pointercancel", endTouch, true);
      c.dispose();
      instance.current = null;
    };
  }, [dark]);
  useEffect(() => {
    instance.current?.setOption(
      {
        ...option,
        animation: !reduced,
        animationDuration: 280,
        animationDurationUpdate: 240,
        tooltip: {
          trigger: "axis", confine: true, renderMode: "richText",
          backgroundColor: dark ? "#24362f" : "#ffffff",
          borderColor: dark ? "#486050" : "#c8dcd2",
          textStyle: { color: dark ? "#eef5f1" : "#1c382f" },
          padding: 10,
          transitionDuration: 0,
          ...option.tooltip,
        },
      },
      { replaceMerge: ["series", "xAxis", "yAxis", "dataZoom"] },
    );
  }, [option, dark, reduced]);
  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      style={{ height, width: "100%", minWidth: 0, touchAction: touchEnabled.current ? "pan-y pinch-zoom" : undefined }}
    />
  );
}
export const grid = { left: 50, right: 50, top: 33, bottom: 34 };
export const yAxis = {
  type: "value" as const,
  axisLabel: { fontSize: 11 },

};
export function xAxis(dates: string[]) {
  return {
    type: "category" as const,
    data: dates,
    axisTick: { show: false },
    axisLabel: {
      hideOverlap: true,
      fontSize: 11,
      formatter: (s: string) => (s.length === 10 ? s.slice(5) : s),
    },
  };
}

