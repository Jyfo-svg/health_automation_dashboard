import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { parseStrava, stravaColumns, publicRide } from "./strava";
import { mapping } from "./huawei";
import { grouped, totals, type Ride } from "../src/utils/cycling";
import { mergeWorkoutDay, workoutDays, workoutTypes } from "../src/utils/workouts";
import { availableMetrics, category } from "../src/utils/metricCatalog";
import { periodStart } from "../src/utils/dateRange";
import { balanceScore, withRideMetrics, calendarPoints, flatten } from "../src/utils/analytics";
import type { Daily } from "../src/types/health";

const header = Array(35).fill("");
Object.assign(header, stravaColumns);
function csv(id: string, type = "骑行", meters = "12000") {
  const r = Array(35).fill("");
  Object.assign(r, {
    0: id,
    1: "2024年12月31日 16:01:02",
    3: type,
    5: "4100",
    6: String(+meters / 1000),
    15: "4100.0",
    16: "3600",
    17: meters,
    18: "8",
    20: "0",
    31: "0",
    34: "0",
  });
  return r.join(",");
}
const parsed = parseStrava([header.join(","), csv("1"), csv("1"), csv("2"), csv("3", "跑步")].join("\n"));
assert.equal(parsed.duplicates, 1);
assert.equal(parsed.shifted, 2);
assert.throws(() => parseStrava([header.join(","), csv("1"), csv("1", "骑行", "11000")].join("\n")));
const [a, b] = parsed.rides,
  date = "2025-01-01";
assert.deepEqual(
  [a.date, a.start, a.moving, a.km, a.peak, a.ascent, a.hr, a.kcal],
  [date, "00:01:02", 60, 12, 28.8, 0, null, 0],
);
assert.notEqual(publicRide(a).id, a.id);
assert.equal(publicRide(a).start, "00:01");
const daily: Daily = {
  date,
  history: { active_kcal: 321, total_kcal: 2200, ring_kcal: 321.4, intake_kcal: 1900 },
  workouts: [
    {
      type: "骑行",
      source: "huawei",
      duration_minutes: 61,
      distance_km: 12.01,
      start_time: "00:02",
      kcal: 410,
    },
    { type: "骑行", source: "manual", duration_minutes: 45, distance_km: 12, start_time: "09:00", kcal: 220 },
    { type: "力量训练", source: "adb", duration_minutes: 30, kcal: 110, start_time: "10:00" },
  ],
};
const initial = flatten(daily);
const r = mergeWorkoutDay(daily, [
  { ...a, kcal: 310 },
  { ...b, kcal: null },
]);
assert.equal(r.rows.length, 4);
assert.equal(r.energy.get("户外骑行"), 530);
assert.equal(r.minutes.get("户外骑行"), 165);
assert.equal(r.energy.get("力量训练"), 110);
assert.deepEqual(flatten(daily), initial);
const uncertain = mergeWorkoutDay(
  { date, workouts: [], history: { workout_types: "骑行", workout_count: 1, workout_kcal: 700 } },
  [a],
);
assert.equal(uncertain.energy.get("户外骑行"), 0);
const gap = calendarPoints([], "2024-12-31", "2025-01-02");
const display = workoutDays([], gap, [a, a, b, { ...a, id: "3", date: "2024-12-30" }]);
assert.equal(display.get(date)?.rows.length, 2);
assert.equal(display.get(date)?.minutes.get("户外骑行"), 120);
assert(!display.has("2024-12-30"));
assert.deepEqual(gap[1].v, {});
assert.equal(totals([a, { ...b, moving: 30 }, { ...b, km: null }, { ...b, moving: 0 }]).speed, 16);
assert.equal(totals([{ ...a, kcal: null }]).kcal, null);
assert.equal(grouped([a, b], "week").size, 1);
assert.equal(grouped([a, b], "month").size, 1);
assert.deepEqual([-1, 0, 0.01, 100].map(balanceScore), [0, 0, 100, 100]);
assert.deepEqual(workoutTypes, ["户外跑步", "力量训练", "户外骑行"]);
const keys = availableMetrics([{ date, v: { basketball_count: 3, badminton_minutes: 42 } }]);
assert.ok(keys.every((k) => !k.startsWith("basketball") && !k.startsWith("badminton")));
for (const k of ["ride_minutes", "ride_count", "ride_km"]) {
  assert.ok(keys.includes(k));
  assert.equal(category(k), "活动");
}
assert.deepEqual(withRideMetrics(gap, display)[1].v, { ride_count: 2, ride_km: 24, ride_minutes: 120 });
assert.deepEqual(gap[1].v, {});
assert.equal(periodStart("2024-11-09", "2026-12-07", "week"), "2026-12-07");
assert.equal(periodStart("2024-11-09", "2026-12-07", "quarter"), "2026-10-01");
const mixed: Daily = {
  date,
  workouts: [],
  history: {
    workout_types: "篮球、户外跑步",
    workout_count: 2,
    workout_minutes: 80,
    workout_kcal: 500,
    run_count: 1,
    run_minutes: 30,
    basketball_count: 1,
    basketball_minutes: 50,
    active_kcal: 740,
  },
};
const clean = flatten(mixed).v;
assert.deepEqual([clean.exercise, clean.workout_count, clean.active_kcal], [30, 1, 740]);
assert.equal(clean.basketball_count, undefined);
assert.equal(clean.workout_kcal, undefined);
assert.equal(mergeWorkoutDay(mixed).energy.size, 0);
const file = "public/data/cycling-snapshot.json";
if (existsSync(file)) {
  const rides: Ride[] = JSON.parse(readFileSync(file, "utf8")).rides;
  const health: Daily[] = JSON.parse(readFileSync("public/data/health-snapshot.json", "utf8")).records;
  assert.equal(new Set(rides.map((r) => r.id)).size, rides.length);
  for (const ride of rides) {
    assert.deepEqual(Object.keys(ride).sort(), Object.keys(publicRide(a)).sort());
    assert.match(ride.id, /^[a-f0-9]{24}$/);
  }
  const before = health.map(flatten);
  const axis = calendarPoints(before, health[0].date, health.at(-1)!.date);
  const workouts = workoutDays(health, axis, rides);
  for (const day of workouts.values()) {
    assert.ok(day.rows.every((w) => workoutTypes.includes(w.type)));
    assert.ok([...day.minutes.keys(), ...day.energy.keys()].every((k) => workoutTypes.includes(k)));
  }
  const received = [...workouts.values()].flatMap((d) => d.rows.filter((w) => w.rideId));
  assert.deepEqual(
    received.map((w) => w.rideId).sort(),
    rides
      .filter((r) => workouts.has(r.date))
      .map((r) => r.id)
      .sort(),
  );
  assert.deepEqual(health.map(flatten), before);
  for (const [date, group] of grouped(rides)) {
    const day = workouts.get(date);
    if (!day) continue;
    const summary = totals(group);
    if (!day.rows.some((w) => w.type === "户外骑行" && !w.rideId)) {
      assert.equal(day.energy.get("户外骑行") ?? null, summary.kcal);
      assert.equal(day.minutes.get("户外骑行") ?? null, summary.moving);
    }
  }
  if (process.argv[2]) {
    const baseline: Daily[] = JSON.parse(readFileSync(process.argv[2], "utf8")).records;
    const previous = new Map(baseline.map((d) => [d.date, d]));
    const all = new Map(health.map((d) => [d.date, d]));
    for (const d of baseline) {
      assert.deepEqual(all.get(d.date), d);
      assert.deepEqual(flatten(all.get(d.date)!), flatten(d));
    }
    for (const d of health.filter((d) => !previous.has(d.date))) {
      assert.ok(!d.daily_diet);
      for (const k of Object.keys(d.history ?? {})) assert.ok(Object.hasOwn(mapping, k));
      for (const w of d.workouts)
        assert.ok(
          Object.keys(w).every((k) =>
            [
              "source",
              "type",
              "start_time",
              "duration_minutes",
              "kcal",
              "distance_km",
              "avg_bpm",
              "max_bpm",
            ].includes(k),
          ),
        );
    }
    console.log("逐字段保留", baseline.length, "天，新日期均符合白名单");
  }
  console.log({
    health: health.length,
    first: axis[0].date,
    last: axis.at(-1)!.date,
    rides: rides.length,
    dates: grouped(rides).size,
    sport: received.length,
    sportDates: new Set(received.map((w) => w.date)).size,
  });
}
console.log("通过骑行时间、单位、重复 ID、同日多骑、跨源去重、空值、缺日和健康指标隔离校验");
