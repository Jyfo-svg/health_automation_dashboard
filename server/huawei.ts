import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { validDate, type Daily } from "../src/types/health";
import type { History, HistoryKey } from "../src/types/history";
import { parseCsv } from "./csv";
import { localStamp } from "./strava";

export function readEntries(path: string, accept: (name: string) => boolean) {
  let size = 0;
  return unzipSync(readFileSync(path), {
    filter: (e) => {
      if (!accept(e.name)) return false;
      if ((size += e.originalSize) > 600_000_000) throw Error("选中条目过大");
      return true;
    },
  });
}
export function oneCsv(files: Record<string, Uint8Array>, suffix: string) {
  const keys = Object.keys(files).filter((k) => k.endsWith(suffix));
  if (keys.length !== 1) throw Error("缺失或重复的 CSV " + suffix);
  return new TextDecoder("utf-8", { fatal: true }).decode(files[keys[0]]);
}
const stages = {
  deep_minutes: "深睡时长(分钟)",
  light_minutes: "浅睡时长(分钟)",
  rem_minutes: "快速眼动时长(分钟)",
  nap_minutes: "午睡时长(分钟)",
};
const ring = {
  steps: "stepUserValue",
  moderate_minutes: "durationUserValue",
  activity_hours: "activeUserValue",
  ring_kcal: "calorieUserValue",
};
const sleep = {
  score: "sleepScore",
  latency_minutes: "sleepLatency",
  efficiency_pct: "sleepEfficiency",
  continuity_score: "deepPart",
  sleep_bpm: "avgHeartrate",
  sleep_resp: "avgBreathrate",
  sleep_hrv: "avgHrv",
  sleep_spo2: "avgOxygenSaturation",
};
export const mapping = {
  ...stages,
  ...ring,
  ...sleep,
  ring_kcal: "300002 calorieUserValue / 1000 (kcal)",
  night_minutes: "深睡 + 浅睡 + REM",
  sleep_hours: "睡眠总时长(分钟) / 60，含午睡",
  awake_count: "夜间分期内部连续 WAKE 段数",
  awake_minutes: "内部 WAKE 毫秒 / 60000",
  active_kcal: "round(calorieUserValue / 1000)",
  avg_bpm: "动态心率样本均值",
  max_bpm: "动态心率样本最大值",
  min_bpm: "动态心率样本最小值",
  hr_samples: "有效动态样本数",
  resting_bpm: "500024 最后一次 restBpm",
};
const sports: Record<number, string> = {
  4: "户外跑步",
  117: "力量训练",
  106: "羽毛球",
  109: "篮球",
  3: "骑行",
};
type Raw = {
  type: number;
  startTime: number;
  endTime: number;
  summaryData: string;
  samplePoints: { key: string; value: string; startTime: number; endTime: number }[];
};
type Motion = {
  sportType: number;
  startTime: number;
  endTime: number;
  totalTime: number;
  totalDistance: number;
  totalCalories: number;
  duplicateTrack: number;
  attribute?: string;
};
type Segment = [number, number, boolean];
type Observation = {
  history: History;
  bpm: number[];
  restAt: number;
  night: Segment[];
  longest: number;
  workouts: Daily["workouts"];
};
const between = (v: number, min = 0, max = Infinity) => Number.isFinite(v) && v >= min && v <= max;
const dateOf = (ms: number) => localStamp(ms).slice(0, 10);
function parseMotion(text: string) {
  // Some exports use unquoted decimal kilometre keys. Only repair numeric maps, never evaluate their contents.
  return JSON.parse(
    text.replace(/"partTimeMap"\s*:\s*\{[\d.,:\s-]+\}/g, (body) =>
      body.replace(/([{,]\s*)(\d+(?:\.\d+)?)\s*:/g, '$1"$2":'),
    ),
  ) as Motion[];
}
export function parseHuawei(path: string) {
  const files = readEntries(
    path,
    (n) =>
      n.endsWith("/健康按日汇总.csv") ||
      /\/(?:health detail data|sample sequence data|motion path detail data)\d*\.json$/.test(n),
  );
  const [header, ...rows] = parseCsv(oneCsv(files, "/健康按日汇总.csv"));
  const required = ["日期", "睡眠总时长(分钟)", ...Object.values(stages), "清醒次数", "平均睡眠血氧"];
  if (required.some((k) => header.filter((h) => h === k).length !== 1)) throw Error("华为日表字段缺失或重复");
  const days = new Map<string, Observation>(),
    invalid: string[] = [],
    repairs: string[] = [],
    failures: string[] = [],
    skipped: Record<string, number> = {};
  let rawMotions = 0,
    duplicateMotions = 0,
    negativeOxygen = 0,
    zeroWake = 0;
  for (const row of rows) {
    const cell = (key: string) => row[header.indexOf(key)];
    const date = cell("日期");
    if (!validDate(date) || days.has(date) || row.length !== header.length)
      throw Error("华为日表日期冲突或列数错误");
    const h: History = {};
    function minutes(k: string) {
      const x = cell(k);
      if (!x) return null;
      if (!/^\d+(\.\d+)?$/.test(x) || !between(+x, 0, 1440)) {
        invalid.push(date + " " + k);
        return null;
      }
      return Number(x);
    }
    const total = minutes("睡眠总时长(分钟)");
    const [deep, light, rem, nap] = Object.values(stages).map(minutes);
    if (
      total &&
      deep != null &&
      light != null &&
      rem != null &&
      nap != null &&
      Math.abs(total - deep - light - rem - nap) < 0.02
    ) {
      h.sleep_hours = total / 60;
      h.nap_minutes = nap;
      if (deep + light + rem > 0)
        Object.assign(h, {
          deep_minutes: deep,
          light_minutes: light,
          rem_minutes: rem,
          night_minutes: deep + light + rem,
        });
    } else if (total) invalid.push(date + " 睡眠分期不完整");
    if (Number(cell("平均睡眠血氧")) < 0) negativeOxygen++;
    if (cell("清醒次数") && Number(cell("清醒次数")) === 0) zeroWake++;
    days.set(date, { history: h, bpm: [], restAt: 0, night: [], longest: 0, workouts: [] });
  }
  function motion(x: Motion) {
    rawMotions++;
    const type = sports[x.sportType];
    if (!type) {
      skipped[x.sportType] = (skipped[x.sportType] ?? 0) + 1;
      return;
    }
    if (
      !between(x.startTime, 1) ||
      !between(x.endTime, x.startTime) ||
      !between(x.totalTime, 1, x.endTime - x.startTime + 60000)
    ) {
      invalid.push("运动时间无效 #" + rawMotions);
      return;
    }
    const stamp = localStamp(x.startTime),
      d = days.get(stamp.slice(0, 10)),
      start_time = stamp.slice(11, 16);
    if (!d) {
      invalid.push("运动不在日表 " + stamp.slice(0, 10));
      return;
    }
    if (x.duplicateTrack === 1 || d.workouts.some((w) => w.type === type && w.start_time === start_time)) {
      duplicateMotions++;
      return;
    }
    const pulses = Array.from((x.attribute ?? "").matchAll(/tp=h-r;k=\d+;v=(\d+(?:\.\d+)?);/g), (m) =>
      Number(m[1]),
    ).filter((v) => between(v, 25, 240));
    d.workouts.push({
      source: "huawei",
      type,
      start_time,
      duration_minutes: x.totalTime / 60000,
      ...(between(x.totalDistance, 1) ? { distance_km: x.totalDistance / 1000 } : {}),
      ...(between(x.totalCalories) ? { kcal: x.totalCalories / 1000 } : {}),
      ...(pulses.length
        ? {
            avg_bpm: Math.round(pulses.reduce((a, b) => a + b, 0) / pulses.length),
            max_bpm: Math.max(...pulses),
          }
        : {}),
    });
  }
  function observe(x: Raw) {
    if (![9, 7, 500024, 300002, 700013].includes(x.type) || !between(x.endTime, 1)) return;
    const date = dateOf(x.type === 7 ? x.startTime : x.endTime),
      d = days.get(date);
    if (!d) return;
    const h = d.history;
    if (x.type === 700013) {
      if (!h.night_minutes || !x.summaryData) return;
      const v = JSON.parse(x.summaryData),
        span = x.endTime - x.startTime;
      if (!between(v.sleepScore, 1, 100) || span <= d.longest) return;
      d.longest = span;
      for (const [field, key] of Object.entries(sleep)) {
        const k = field as HistoryKey;
        delete h[k];
        const n = v[key];
        if (
          between(
            n,
            field === "latency_minutes" ? 0 : 1,
            ["score", "sleep_spo2", "efficiency_pct", "continuity_score"].includes(field) ? 100 : 254,
          )
        )
          h[k] = n;
        else if (n != null) invalid.push(date + " " + field);
      }
      return;
    }
    for (const p of x.samplePoints) {
      if (x.type === 9) {
        if (/^PROFESSIONAL_SLEEP_(WAKE|DEEP|SHALLOW|DREAM)$/.test(p.key) && p.startTime < p.endTime)
          d.night.push([p.startTime, p.endTime, p.key.endsWith("WAKE")]);
      } else if (x.type === 7 && p.key === "DATA_POINT_DYNAMIC_HEARTRATE") {
        if (between(+p.value, 25, 240)) d.bpm.push(+p.value);
        else invalid.push(date + " 动态心率");
      } else if (x.type === 500024 && p.endTime > d.restAt) {
        const n = JSON.parse(p.value).restBpm;
        if (between(n, 25, 240)) {
          d.restAt = p.endTime;
          h.resting_bpm = n;
        }
      } else if (x.type === 300002 && p.key === "SPORT_GOAL_ACHIEVEMENT_DATA") {
        const v = JSON.parse(p.value);
        for (const [field, key] of Object.entries(ring)) {
          const k = field as HistoryKey,
            n = v[key];
          if (n == null) continue;
          if (
            !Number.isSafeInteger(n) ||
            !between(
              n,
              0,
              { steps: 200000, moderate_minutes: 1440, activity_hours: 24, ring_kcal: 30000000 }[
                field as keyof typeof ring
              ],
            )
          ) {
            invalid.push(date + " " + field);
            continue;
          }
          if (field === "ring_kcal" && v.calorieIsRingNew !== 1) continue;
          // Multiple devices contain cumulative daily counters. Do not add them.
          h[k] = Math.max(Number(h[k] ?? 0), field === "ring_kcal" ? n / 1000 : n);
        }
      }
    }
  }
  for (const [name, bytes] of Object.entries(files)) {
    if (!name.endsWith(".json")) continue;
    const text = strFromU8(bytes);
    if (name.includes("/motion path")) {
      let sessions: Motion[];
      try {
        sessions = JSON.parse(text);
      } catch {
        try {
          sessions = parseMotion(text);
          repairs.push(name.split("/").pop()!);
        } catch {
          failures.push(name.split("/").pop()!);
          continue;
        }
      }
      sessions.forEach(motion);
    } else (JSON.parse(text) as Raw[]).forEach(observe);
  }
  for (const [date, { history: h, bpm, night }] of days) {
    if (typeof h.ring_kcal === "number") h.active_kcal = Math.round(h.ring_kcal);
    if (bpm.length)
      Object.assign(h, {
        hr_samples: bpm.length,
        min_bpm: Math.min(...bpm),
        max_bpm: Math.max(...bpm),
        avg_bpm: +(bpm.reduce((a, b) => a + b, 0) / bpm.length).toFixed(3),
      });
    if (!h.night_minutes || !night.length) continue;
    night.sort((a, b) => a[0] - b[0]);
    while (night[0]?.[2]) night.shift();
    while (night.at(-1)?.[2]) night.pop();
    let count = 0,
      awake = 0,
      asleep = 0;
    for (const [i, [a, b, wake]] of night.entries()) {
      if (!wake) {
        asleep += b - a;
        continue;
      }
      if (!night[i - 1]?.[2] || night[i - 1][1] !== a) count++;
      awake += b - a;
    }
    if (asleep / 60000 === h.night_minutes) {
      h.awake_count = count;
      h.awake_minutes = awake / 60000;
    } else invalid.push(date + " 分期与夜间总量冲突");
  }
  return {
    days,
    stats: { rawMotions, duplicateMotions, skipped, negativeOxygen, zeroWake, invalid, repairs, failures },
  };
}
