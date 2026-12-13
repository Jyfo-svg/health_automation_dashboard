import { day } from "../types/health";

export const dateOptions = [
  { value: "week", label: "本周" },
  { value: "month", label: "本月" },
  { value: "quarter", label: "本季" },
  { value: "year", label: "今年" },
  { value: "all", label: "全部" },
  { value: "custom", label: "自定义" },
];

export function periodStart(first: string, last: string, preset: string) {
  const anchor = new Date(last + "T12:00:00");
  const starts: Record<string, string> = {
    week: day(-((anchor.getDay() + 6) % 7), anchor),
    month: day(1 - anchor.getDate(), anchor),
    quarter: day(0, new Date(anchor.getFullYear(), 3 * Math.floor(anchor.getMonth() / 3), 1)),
    year: last.slice(0, 4) + "-01-01",
  };
  const start = starts[preset] ?? first;
  return start < first ? first : start;
}
