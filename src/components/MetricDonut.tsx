import { oneDecimal } from "../utils/analytics";
import { EChartBox } from "./EChartBox";

export type Slice = { name: string; value: number; itemStyle?: { color: string } };

export default function MetricDonut({ title, unit, data }: {
  title: string;
  unit: string;
  data: Slice[];
}) {
  if (!data.some(({ value }) => value > 0)) {
    return <small>{data.length ? "所选指标合计为零" : "暂无可用于计算占比的记录"}</small>;
  }

  return <EChartBox
    label={title}
    height={200}
    option={{
      tooltip: {
        trigger: "item",
        triggerOn: "mousemove|click",
        confine: true,
        renderMode: "richText",
        backgroundColor: "#1c283a",
        borderColor: "#344357",
        textStyle: { color: "#ecf2fa" },
        formatter(params) {
          const slice = Array.isArray(params) ? params[0] : params;
          if (typeof slice?.value !== "number") return "";
          return `${slice.name}  ${oneDecimal(slice.value)} ${unit} (${oneDecimal(slice.percent ?? 0)}%)`;
        },
      },
      legend: { type: "scroll", bottom: 0, textStyle: { color: "#9bacbe" } },
      series: [{
        type: "pie",
        radius: ["47%", "68%"],
        label: { show: false },
        data,
      }],
    }}
  />;
}
