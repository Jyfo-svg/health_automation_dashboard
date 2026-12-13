import { day, validDate } from "../../src/types/health";
import type { UiNode } from "./adbClient";
export const labels = (n: UiNode) => [n.text, n.description].filter(Boolean);
type Read = (s: string) => number | string | undefined;
const numeric =
  (units: string): Read =>
  (s) => {
    const m = s
      .replaceAll(",", "")
      .match(new RegExp("^(\\d+(?:\\.\\d+)?)\\s*(?:" + units + ")?$", "i"));
    return m ? +m[1] : undefined;
  };
const duration: Read = (s) => {
  s = s.split(/[|｜]/, 1)[0].trim();
  const clock = s.match(/^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)$/);
  if (clock)
    return Number(
      (+(clock[1] ?? 0) * 60 + +clock[2] + +clock[3] / 60).toFixed(2),
    );
  const m = s.match(/^(?:(\d+)\s*(?:小时|时))?\s*(?:(\d+)\s*(?:分钟|分))?$/);
  return m && (m[1] || m[2])
    ? +(m[1] ?? 0) * 60 + +(m[2] ?? 0)
    : numeric("min")(s);
};
const bpm = numeric("次/分(?:钟)?|bpm"),
  kcal = numeric("千卡|大卡|kcal"),
  grams = numeric("克|g"),
  time: Read = (s) => s.match(/^(?:[01]\d|2[0-3]):[0-5]\d$/)?.[0];
const displayedAmount =
  (unit: "energy" | "grams"): Read =>
  (s) => {
    const exact = unit === "energy" ? kcal(s) : grams(s);
    if (exact !== undefined) return exact;
    const suffix = unit === "energy" ? "(?:千卡|大卡|kcal)" : "(?:克|g)";
    const match = s.match(
      new RegExp("^([\\d,]+(?:\\.\\d+)?)\\s*" + suffix + "(?=\\s|\\d+%|%|$)", "i"),
    );
    return match ? Number(match[1].replaceAll(",", "")) : undefined;
  };
const score: Read = (s) => {
  const m = s.match(/^(?<!小时)(100|[1-9]?\d)\s*分?$/);
  return m ? +m[1] : undefined;
};
type Rule = [string, string, Read];
const rules: Record<string, Rule[]> = {
  activity: [
    [
      "steps",
      "今日步数|步数",
      (s) =>
        numeric("步")(s) ??
        (s.match(/^(\d[\d,]*)\s*\/\s*\d[\d,]*\s*步$/)?.[1]
          ? Number(s.match(/^(\d[\d,]*)\s*\//)![1].replaceAll(",", ""))
          : undefined),
    ],
    ["distance_km", "距离|步行距离", numeric("公里|千米|km")],
    ["active_kcal", "活动热量|活动消耗|活动千卡", kcal],
    ["total_kcal", "全天总消耗|总消耗|总热量消耗", kcal],
    ["active_minutes", "活动时长", duration],
    ["moderate_minutes", "中高强度活动时长", duration],
    ["activity_hours", "活动小时数", numeric("小时")],
    ["ring_kcal", "活动圆环消耗", kcal],
    ["standing_hours", "站立小时|站立时长", numeric("小时")],
  ],
  sleep: [
    ["score", "睡眠评分|睡眠得分", score],
    ...Object.entries({
      total_minutes: "睡眠总时长|睡眠时长|总睡眠|夜间睡眠",
      deep_minutes: "深睡|深度睡眠",
      light_minutes: "浅睡|浅度睡眠",
      rem_minutes: "快速眼动|快速眼动睡眠",
      night_minutes: "夜间睡眠时长|夜间睡眠",
      nap_minutes: "零星小睡时长|零星小睡",
      latency_minutes: "入睡潜伏期",
      awake_minutes: "清醒|清醒时长",
    }).map(([k, l]): Rule => [k, l, duration]),
    ["breathing_quality", "呼吸质量", score],
    ["deep_pct", "深睡比例", numeric("%|％")],
    ["light_pct", "浅睡比例", numeric("%|％")],
    ["rem_pct", "快速眼动比例", numeric("%|％")],
    ["sleep_hrv", "睡眠平均心率变异性", numeric("毫秒|ms")],
    ["sleep_spo2", "睡眠平均血氧饱和度", numeric("%|％")],
    ["efficiency_pct", "睡眠效率", numeric("%|％")],
    ["sleep_bpm", "睡眠平均心率", bpm],
    ["sleep_resp", "睡眠平均呼吸率", bpm],
    ["continuity_score", "深睡连续性", score],
    ["awake_count", "清醒次数|清醒频次", numeric("次")],
    ["bed_time", "入睡时间", time],
    ["wake_time", "醒来时间|起床时间", time],
  ],
  heart: [
    ["resting_bpm", "静息心率", bpm],
    ["avg_bpm", "平均心率|日均心率", bpm],
    ["min_bpm", "最低心率", bpm],
    ["max_bpm", "最高心率", bpm],
    ["hr_samples", "动态心率有效采样数", numeric("个")],
    ["fat_burn_minutes", "燃脂时长|脂肪燃烧", duration],
    ["cardio_minutes", "有氧时长|有氧耐力", duration],
  ],
  diet: [
    ...Object.entries({
      intake_kcal: "总摄入|摄入热量|饮食摄入|已摄入|摄入",
      target_kcal: "目标热量|推荐摄入",
      breakfast_kcal: "早餐",
      lunch_kcal: "午餐",
      dinner_kcal: "晚餐",
      snack_kcal: "加餐",
    }).map(([k, l]): Rule => [k, l, displayedAmount("energy")]),
    ["carbs_g", "碳水化合物|碳水", displayedAmount("grams")],
    ["protein_g", "蛋白质", displayedAmount("grams")],
    ["fat_g", "脂肪", displayedAmount("grams")],
    ["resting_kcal", "静息消耗", kcal],
    ["meals", "饮食记录餐次数|已记录餐次", numeric("次|餐")],
    ["foods", "食物记录条数", numeric("条")],
    ["missing_macro_foods", "有热量但三大营养素均为零的条数", numeric("条")],
    ["water_ml", "饮水量", numeric("毫升|ml")],
  ],
  workout: [
    ["start_time", "开始时间", time],
    ["duration_minutes", "运动时长|运动时间|时长", duration],
    ["distance_km", "运动距离|距离", numeric("公里|km")],
    ["kcal", "总消耗热量|运动消耗|热量|消耗", kcal],
    ["avg_bpm", "平均心率", bpm],
    ["max_bpm", "最高心率", bpm],
  ],
};
function lookup(nodes: UiNode[], label: string, parse: Read) {
  const pattern = new RegExp("^(?:" + label + ")(?:\\s*[：:]?\\s*)(.*)$");
  for (const anchor of nodes)
    for (const str of labels(anchor)) {
      const m = str.trim().match(pattern);
      if (!m) continue;
      const direct = parse(m[1].trim());
      if (direct !== undefined) return direct;
      if (m[1]) continue;
      const candidates = nodes
        .flatMap((n) =>
          labels(n).map((s) => ({
            value: parse(s.trim()),
            dx: Math.abs(n.centerX - anchor.centerX),
            dy: Math.abs(n.centerY - anchor.centerY),
          })),
        )
        .filter((c) => c.value !== undefined && c.dy <= 100 && c.dx <= 850)
        .sort(
          (a, b) => Math.hypot(a.dx, a.dy * 2.6) - Math.hypot(b.dx, b.dy * 2.6),
        );
      if (candidates.length) return candidates[0].value;
    }
}
export function parsePage(
  kind: "activity" | "sleep" | "heart" | "diet" | "workout",
  nodes: UiNode[],
) {
  const out: Record<string, string | number> = {};
  for (const [k, l, p] of rules[kind]) {
    const value = lookup(nodes, l, p);
    if (value !== undefined) out[k] = value;
  }
  if (kind === "activity" && out.steps === undefined) {
    const stepNode = nodes.find((n) => n.resourceId.endsWith(":id/step_text"));
    const count = stepNode?.text.match(/^(\d[\d,]*)\s*\//)?.[1];
    if (count) out.steps = Number(count.replaceAll(",", ""));
  }
  if (kind === "sleep") {
    const stages: Record<string,string> = {深睡:"deep_minutes",浅睡:"light_minutes",快速眼动:"rem_minutes"};
    for (const [i,n] of nodes.entries()) {
      if (n.resourceId.endsWith("/ring_chart_legend_title") && stages[n.text]) {
        const value = nodes.slice(i+1).find(item => item.resourceId.endsWith("/ring_chart_item_value"));
        const minutes = value && duration(value.text);
        if (minutes !== undefined) out[stages[n.text]] = minutes;
      }
      for (const label of labels(n)) {
        const match = label.trim().match(/^(?:\d{1,2}\/\d{1,2}\s*)?(入睡|醒来)\s*((?:[01]\d|2[0-3]):[0-5]\d)$/);
        if (match) out[match[1] === "入睡" ? "bed_time" : "wake_time"] = match[2];
      }
      if (!n.resourceId.endsWith("/sleep_expand_card")) continue;
      const metric = n.description.match(/^(平均心率变异性\s*\(HRV\)|平均血氧饱和度|平均呼吸率|平均心率|深睡连续性|清醒次数|呼吸质量|深睡比例|浅睡比例|快速眼动比例)[，,:：]\s*(\d+(?:\.\d+)?)/);
      if (metric) {
        const fields: Record<string,string> = {"平均心率变异性(HRV)":"sleep_hrv",平均血氧饱和度:"sleep_spo2",平均呼吸率:"sleep_resp",平均心率:"sleep_bpm",呼吸质量:"breathing_quality",深睡比例:"deep_pct",浅睡比例:"light_pct",快速眼动比例:"rem_pct",深睡连续性:"continuity_score",清醒次数:"awake_count"};
        out[fields[metric[1].replace(/\s/g,"")]] = Number(metric[2]);
      }
    }
    const total = lookup(nodes, "总睡眠|睡眠总时长", duration);
    const night = lookup(nodes, "夜间睡眠", duration);
    if (total !== undefined) out.total_minutes = total;
    else if (out.total_minutes === undefined && night !== undefined) out.total_minutes = night;
  }
  if (
    kind === "diet" &&
    out.intake_kcal === undefined &&
    ["breakfast_kcal", "lunch_kcal", "dinner_kcal"].every(
      (key) => out[key] !== undefined,
    )
  ) {
    out.intake_kcal =
      Number(out.breakfast_kcal) +
      Number(out.lunch_kcal) +
      Number(out.dinner_kcal) +
      Number(out.snack_kcal ?? 0);
  }
  if (kind === "sleep" && out.score === undefined) {
    const heading = nodes.find((n) =>
      labels(n).some((text) => /睡眠分析与建议/.test(text)),
    );
    if (heading) {
      const candidate = nodes
        .flatMap((n) =>
          labels(n).map((text) => ({ n, value: score(text.trim()) })),
        )
        .filter(
          ({ n, value }) =>
            value !== undefined &&
            n.centerY >= heading.centerY &&
            n.centerY - heading.centerY < 160 &&
            Math.abs(n.centerX - heading.centerX) < 300,
        )
        .sort((a, b) => a.n.centerY - b.n.centerY)[0];
      if (candidate) out.score = candidate.value!;
    }
  }
  if (kind === "heart") {
    const v = lookup(nodes, "心率范围|心率区间", (s) =>
      s
        .match(/^(\d+)\s*[-~～–至]\s*(\d+)(?:\s*(?:次\/分(?:钟)?|bpm))?$/)
        ?.slice(1, 3)
        .join(","),
    );
    if (typeof v === "string")
      [out.min_bpm, out.max_bpm] = v.split(",").map(Number);
  }
  return out;
}
// Date headings also appear above several workouts in a single scrollable list.
export function uiDate(text: string, today: string): string | undefined {
  const s = text.trim(),
    base = new Date(today + "T12:00:00");
  if (/^(今天|今日)(\s|$)/.test(s)) return today;
  if (/^昨天(\s|$)/.test(s)) return day(-1, base);
  const match = s.match(
    /^(?:(\d{4})[年/.-])?(\d{1,2})[月/.-](\d{1,2})(?:日)?(?:$|\s|周|星期)/,
  );
  if (!match) return;
  let result = [
    match[1] ?? today.slice(0, 4),
    match[2].padStart(2, "0"),
    match[3].padStart(2, "0"),
  ].join("-");
  if (!match[1] && result > today)
    result = String(base.getFullYear() - 1) + result.slice(4);
  return validDate(result) ? result : undefined;
}
// All detected sport headings delimit a block, even when we skip that sport.
export function collectedSport(label:string) {
  switch (label.trim()) {
    case "户外跑步": case "跑步": return "户外跑步";
    case "自由训练": return "力量训练";
    default: return undefined;
  }
}
function clock12Or24(text: string): string | undefined {
  const m = text.trim().match(/^(上午|下午)?\s*(\d{1,2}):([0-5]\d)$/);
  if (!m) return;
  let hour = Number(m[2]);
  if (m[1] === "下午" && hour < 12) hour += 12;
  if (m[1] === "上午" && hour === 12) hour = 0;
  if (hour > 23) return;
  return String(hour).padStart(2, "0") + ":" + m[3];
}
export function parseWorkouts(nodes: UiNode[], today: string) {
  const types =
    /^(户外跑步|室内跑步|跑步|健走|步行|户外步行|骑行|户外骑行|游泳|自由训练|力量训练|跳绳|登山|瑜伽|羽毛球|篮球)$/;
  const sorted = [...nodes].sort((a, b) => a.centerY - b.centerY),
    heads = sorted.filter((n) => n.resourceId.endsWith("_chief_sport_type_text") || labels(n).some((t) => types.test(t.trim())));
  const result: { date: string; data: Record<string, string | number> }[] = [];
  for (const [i, h] of heads.entries()) {
    const project = labels(h).map(collectedSport).find(Boolean);
    if (!project) continue;
    const block = sorted.filter(
        (n) =>
          n.centerY >= h.centerY - 5 &&
          n.centerY < (heads[i + 1]?.centerY ?? Infinity) - 5,
      ),
      words = block.flatMap(labels);
    const heading = sorted
      .filter((n) => n.centerY <= h.centerY)
      .flatMap(labels)
      .map((t) => uiDate(t, today))
      .filter(Boolean)
      .at(-1);
    const stamp = words.find((w) => uiDate(w, today) && /\d{1,2}:\d{2}/.test(w));
    const date =
      (stamp ? uiDate(stamp, today) : undefined) ??
      words.map((w) => uiDate(w, today)).find(Boolean) ??
      heading;
    const data = parsePage("workout", block);
    data.type = project;
    const stampTime = stamp?.match(/(?:上午|下午)?\s*\d{1,2}:[0-5]\d/)?.[0];
    const start =
      data.start_time ??
      words.map(clock12Or24).find(Boolean) ??
      (stampTime ? clock12Or24(stampTime) : undefined);
    for (const [field, pattern, read] of [
      ["duration_minutes", /^(?:\d+:)?\d+:\d{2}$|小时|分钟/, duration],
      ["distance_km", /公里|km$/i, numeric("公里|km")],
      ["kcal", /千卡|大卡|kcal$/i, kcal],
    ] as const) {
      if (data[field] != null) continue;
      const value = words
        .filter((w) => w !== start && pattern.test(w))
        .map(read)
        .find((v) => v !== undefined);
      if (value !== undefined) data[field] = value;
    }
    if (data.distance_km == null) {
      const unitIdx = words.findIndex((w) => /^(?:公里|km)$/i.test(w.trim()));
      if (unitIdx > 0) {
        const dist = numeric("公里|km")(words[unitIdx - 1]);
        if (dist !== undefined) data.distance_km = dist;
      }
    }
    if (date && start)
      result.push({ date, data: { ...data, start_time: start } });
  }
  return result;
}
export function parseWorkoutDetail(nodes: UiNode[]) {
  const title =
    nodes.find((n) => n.resourceId.endsWith(":id/action_bar_title"))?.text.trim() ??
    nodes.flatMap(labels).find((t) => collectedSport(t));
  const stamp =
    nodes.find((n) => n.resourceId.endsWith(":id/track_detail_showtime"))?.text.trim() ??
    nodes
      .flatMap(labels)
      .find((t) =>
        /^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(上午|下午)?\s*(\d{1,2}):(\d{2})/.test(
          t.trim(),
        ),
      )
      ?.trim();
  const match = stamp?.match(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(上午|下午)?\s*(\d{1,2}):(\d{2})/,
  );
  const project = collectedSport(title ?? "");
  if (!project || !match) return;
  const [, year, month, datePart, period, hourText, minute] = match;
  let hour = Number(hourText);
  if (period === "下午" && hour < 12) hour += 12;
  if (period === "上午" && hour === 12) hour = 0;
  const date = [year, month.padStart(2, "0"), datePart.padStart(2, "0")].join(
    "-",
  );
  if (!validDate(date) || hour > 23) return;
  const data = parsePage("workout", nodes);
  const kcalText = nodes.find((n) =>
    n.resourceId.endsWith(":id/track_detail_show_speed"),
  )?.text;
  const consumed = kcalText?.match(/总消耗热量\s*([\d,]+(?:\.\d+)?)\s*千卡/);
  if (consumed) data.kcal = Number(consumed[1].replaceAll(",", ""));
  const distanceUnit = nodes.find(n=>n.resourceId.endsWith("/track_detail_show_speed_unit"))?.text;
  if (distanceUnit === "公里" || distanceUnit === "km") {
    const distance = numeric("公里|km")(kcalText ?? "");
    if (distance !== undefined) data.distance_km = distance;
  }
  if (data.distance_km == null) {
    const words = nodes.flatMap(labels);
    const unitIdx = words.findIndex((w) => /^(?:公里|km)$/i.test(w.trim()));
    if (unitIdx > 0) {
      const distance = numeric("公里|km")(words[unitIdx - 1]);
      if (distance !== undefined) data.distance_km = distance;
    }
  }
  data.type = project;
  data.start_time = String(hour).padStart(2, "0") + ":" + minute;
  return { date, data };
}
