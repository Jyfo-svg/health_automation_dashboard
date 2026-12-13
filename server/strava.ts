import { createHash } from "node:crypto";
import { validDate } from "../src/types/health";
import { type Ride, byStart } from "../src/utils/cycling";
import { parseCsv } from "./csv";

export function localStamp(ms: number) {
  // Shanghai has observed UTC+08:00 throughout the archive period.
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 19);
}
export function stravaStamp(raw: string) {
  const m = /^(\d{4})年(\d{1,2})月(\d{1,2})日 (\d{2}:\d{2}:\d{2})$/.exec(raw);
  if (!m) throw Error("活动日期格式无效");
  const utc = m[1] + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0") + "T" + m[4];
  if (!validDate(utc.slice(0, 10)) || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(m[4]))
    throw Error("活动时间无效");
  return { utc, local: localStamp(Date.parse(utc + "Z")) };
}
export const stravaColumns = {
  0: "活动 ID",
  1: "活动日期",
  3: "活动类型",
  5: "全程耗时",
  6: "距离",
  7: "最大心率",
  15: "全程耗时",
  16: "移动时间",
  17: "距离",
  18: "最大速度",
  19: "平均速度",
  20: "海拔爬升",
  29: "平均踏频",
  30: "最大心率",
  31: "平均心率",
  34: "卡路里",
};
export function parseStrava(csv: string) {
  const [header, ...rows] = parseCsv(csv);
  for (const [index, title] of Object.entries(stravaColumns))
    if (header?.[+index] !== title) throw Error("Strava 表头不匹配 " + index + " " + title);
  const byId = new Map<string, Ride>(),
    counts: Record<string, number> = {};
  let shifted = 0,
    duplicates = 0;
  const invalid: string[] = [];
  for (const [i, row] of rows.entries()) {
    if (row.length !== header.length) throw Error("Strava 列数错误 " + (i + 2));
    const type =
      row[3] === "骑行" ? "骑行" : row[3] === "跑步" ? "跑步" : row[3] === "健走" ? "健走" : "其他";
    counts[type] = (counts[type] ?? 0) + 1;
    if (type !== "骑行") continue;
    if (!/^\d+$/.test(row[0])) throw Error("骑行缺少活动 ID");
    const id = row[0],
      { utc, local } = stravaStamp(row[1]);
    function n(index: number, factor = 1, max = Infinity, positive = false) {
      const cell = row[index];
      if (!cell) return null;
      const v = Number(cell) * factor;
      if (!/^\d+(\.\d+)?$/.test(cell) || !Number.isFinite(v) || v > max || (positive && v === 0)) {
        invalid.push("行 " + (i + 2) + " 列 " + index);
        return null;
      }
      return v;
    }
    const km = n(17, 0.001) ?? n(6),
      elapsed = n(15, 1 / 60) ?? n(5, 1 / 60),
      moving = n(16, 1 / 60);
    const maxHr = n(30, 1, 250, true) ?? n(7, 1, 250, true);
    const mismatch = (x: number | null, y: number | null, tol: number) =>
      x != null && y != null && Math.abs(x - y) > tol;
    const speed = n(19, 3.6);
    if (
      mismatch(km, n(6), 0.011) ||
      mismatch(elapsed, n(5, 1 / 60), 0.02) ||
      mismatch(maxHr, n(7, 1, 250, true), 1) ||
      (moving != null && elapsed != null && moving > elapsed + 0.02) ||
      (moving && km != null && mismatch(speed, (km * 60) / moving, 1))
    )
      throw Error("骑行单位或重复列冲突，行 " + (i + 2));
    const ride: Ride = {
      id,
      date: local.slice(0, 10),
      start: local.slice(11),
      km,
      moving,
      elapsed,
      speed,
      peak: n(18, 3.6),
      ascent: n(20),
      kcal: n(34),
      hr: n(31, 1, 250, true),
      maxHr,
      cadence: n(29, 1, 300),
    };
    const prior = byId.get(id);
    if (prior) {
      if (JSON.stringify(prior) !== JSON.stringify(ride)) throw Error("同一活动 ID 内容冲突，行 " + (i + 2));
      duplicates++;
      continue;
    }
    if (ride.date !== utc.slice(0, 10)) shifted++;
    byId.set(id, ride);
  }
  return { rides: [...byId.values()].sort(byStart), counts, duplicates, shifted, invalid };
}
// Project only chart fields. Neither the source ID nor second-level timestamps are published.
export function publicRide(r: Ride): Ride {
  const { date, km, moving, elapsed, speed, peak, ascent, kcal, hr, maxHr, cadence } = r;
  return {
    id: createHash("sha256")
      .update("strava:" + r.id)
      .digest("hex")
      .slice(0, 24),
    date,
    start: r.start.slice(0, 5),
    km,
    moving,
    elapsed,
    speed,
    peak,
    ascent,
    kcal,
    hr,
    maxHr,
    cadence,
  };
}
