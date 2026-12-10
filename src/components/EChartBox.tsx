import { useEffect, useRef } from "react";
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
export const colors = ["#19dab3", "#9c86fb", "#48b7f4", "#f5b66c", "#f2829d"];
export function EChartBox({
  option,
  height = 250,
  label = "数据图表",
}: {
  option: EChartsOption;
  height?: number;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    instance = useRef<echarts.EChartsType | null>(null);
  useEffect(() => {
    const el = ref.current!,
      c = echarts.init(el);
    instance.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      c.dispose();
      instance.current = null;
    };
  }, []);
  useEffect(() => {
    instance.current?.setOption(
      {
        color: colors,
        textStyle: {
          color: "#99a9bb",
          fontFamily: "Inter, system-ui, sans-serif",
        },
        tooltip: {
          trigger: "axis",
          backgroundColor: "#1c283a",
          borderColor: "#344357",
          textStyle: { color: "#ecf2fa" },
          renderMode: "richText",
        },
        animationDuration: 350,
        ...option,
      },
      true,
    );
  }, [option]);
  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      style={{ height, width: "100%", minWidth: 0 }}
    />
  );
}
export const grid = { left: 50, right: 50, top: 33, bottom: 34 };
export const yAxis = {
  type: "value" as const,
  axisLabel: { color: "#8291a5", fontSize: 10 },
  splitLine: { lineStyle: { color: "#263244", type: "dashed" as const } },
  nameTextStyle: { color: "#8a99ad" },
};
export function xAxis(dates: string[]) {
  return {
    type: "category" as const,
    data: dates,
    axisTick: { show: false },
    axisLine: { lineStyle: { color: "#29374a" } },
    axisLabel: {
      color: "#91a0b4",
      fontSize: 10,
      formatter: (s: string) => (s.length === 10 ? s.slice(5) : s),
    },
  };
}
