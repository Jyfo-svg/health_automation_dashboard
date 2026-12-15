import { type Daily } from "../../src/types/health";
import type { History } from "../../src/types/history";
import { type Ride, sameSession, totals } from "../../src/utils/cycling";
import { healthWorkouts, projectName, rideType } from "../../src/utils/workouts";
import { mean } from "../../src/utils/analytics";
import { coverage, measure, type Aggregate, type Measures, type Session, type Source } from "./types";

const sports = [
  ["户外跑步", "run_count", "run_minutes"], ["力量训练", "training_count", "training_minutes"],
  ["羽毛球", "badminton_count", "badminton_minutes"], ["篮球", "basketball_count", "basketball_minutes"],
] as const;
export const workoutUnits = { workout_count: "次", workout_minutes: "min", workout_kcal: "kcal", workout_km: "km" };
export const rideUnits = {
  ride_count: "次", ride_km: "km", ride_minutes: "min", ride_speed: "km/h", ride_peak: "km/h",
  ride_ascent: "m", ride_hr: "bpm", ride_kcal: "kcal", ride_cadence: "rpm",
};
type RideKey = keyof typeof rideUnits;
type RideEntry = { ride: Ride; session: Session };
export type SportDay = { sessions: Session[]; metrics: Measures; cycling: RideEntry[]; noRides: Source[] };

function dailyTotals(sessions: Session[], history: History) {
  const metrics: Measures = {};
  const rides = sessions.filter(s => s.source === "strava");
  const local = sessions.filter(s => s.source !== "strava");
  const namedSports = String(history.workout_types ?? "").split("、").filter(Boolean);
  const excludesRiding = history.workout_count === 0 || (namedSports.length > 0 && !namedSports.includes(rideType));
  const disjoint = excludesRiding && !local.some(s => s.type === rideType) && rides.every(s => s.match === "distinct");
  const uncertain = sessions.some(s => s.match === "possible_duplicate");
  for (const [key, unit] of Object.entries(workoutUnits)) {
    const all = sessions.map(s => s.metrics[key]);
    const complete = all.length > 0 && all.every(m => m.value != null);
    const sum = complete ? all.reduce((n,m) => n + m.value!,0) : null;
    const archived = key === "workout_km" ? undefined : history[key as keyof History];
    const localValues = local.map(s => s.metrics[key]);
    const localMinimum = localValues.reduce((n,m) => n + (m.value ?? 0),0);
    // Daily totals include local sessions. Only add external rides when the
    // archive explicitly excludes riding and no local ride contradicts it.
    const archiveCoversLocal = typeof archived === "number" && archived >= localMinimum &&
      !(history.workout_count === 0 && local.length > 0);
    if (archiveCoversLocal && !rides.length) {
      metrics[key] = measure(archived,unit,["daily_history"],"archived_daily_total");
    } else if (archiveCoversLocal && disjoint) {
      const external = rides.map(s => s.metrics[key].value);
      const combined = external.every(n => n != null) ? external.reduce<number>((n,v) => n + v!,archived) : null;
      metrics[key] = measure(combined,unit,["daily_history","strava"],"disjoint_archive_plus_rides");
    } else {
      const unknownOverlap = typeof archived === "number" && archived > 0 && !namedSports.length && rides.length > 0;
      metrics[key] = measure(uncertain || unknownOverlap ? null : sum,unit,all.flatMap(m => m.source),"complete_session_sum");
    }
  }
  return metrics;
}

function closeStart(a: string | null | undefined, b: string) {
  if (!a) return true;
  const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return Math.abs(minutes(a) - minutes(b)) <= 2;
}
export function sportDay(day: Daily, rides: Ride[]): SportDay {
  const history = { ...day.history };
  if (history.workout_types) history.workout_types = String(history.workout_types)
    .split(/[、,，;；]/).map(s => projectName(s.trim())).join("、");
  const workouts = day.workouts.map(w => ({ ...w, type: projectName(w.type ?? "") }));
  const rows = healthWorkouts({ ...day, history, workouts }, sports).rows.filter(w =>
    !(w.summary && w.count === 0 && !w.duration_minutes && !w.distance_km && !w.kcal));
  const sessions: Session[] = [];
  const cycling: RideEntry[] = [];
  const candidates = rows.map(w => w.type === rideType && !w.summary ? rides.filter(r => sameSession(w, r)) : []);
  const matched = new Set<Ride>();
  function add(type: string, start: string | null, summary: boolean, source: Source, match: Session["match"],
    count: unknown, minutes: unknown, kcal: unknown, km: unknown, ride?: Ride) {
    const method = summary ? "historical_remainder" : "session_record";
    const inputs: Source[] = [source];
    if (summary) for (const w of workouts) {
      if (w.type === type && w.source !== "demo") inputs.push(w.source);
    }
    const metrics = {
      workout_count: measure(count,workoutUnits.workout_count,inputs,method),
      workout_minutes: measure(minutes,workoutUnits.workout_minutes,inputs,method),
      workout_kcal: measure(kcal,workoutUnits.workout_kcal,inputs,method),
      workout_km: measure(km,workoutUnits.workout_km,inputs,method),
    };
    const session: Session = { type, start, kind: summary ? "historical_summary" : "detail", source, match, metrics };
    sessions.push(session);
    if (ride) cycling.push({ ride, session });
  }
  for (const [i, w] of rows.entries()) {
    const matches = candidates[i];
    if (matches.length === 1 && candidates.filter(list => list.includes(matches[0])).length === 1) {
      matched.add(matches[0]);
      continue;
    }
    const source = w.summary ? "daily_history" : w.source;
    if (!source || source === "demo") continue;
    const ambiguous = w.type === rideType && rides.some(r => closeStart(w.start_time, r.start) &&
      (w.summary || !w.start_time || matches.length || w.duration_minutes == null || w.distance_km == null || r.km == null ||
        (r.elapsed == null && r.moving == null)));
    const ride: Ride | undefined = w.type !== rideType ? undefined : {
      id: String(i), date: day.date, start: w.start_time ?? "", km: w.distance_km ?? null, moving: w.duration_minutes ?? null,
      elapsed: null, kcal: w.kcal ?? null, hr: w.avg_bpm ?? null, maxHr: w.max_bpm ?? null,
      speed: null, peak: null, cadence: null, ascent: null,
    };
    add(w.type, w.start_time ?? null, w.summary, source, ambiguous ? "possible_duplicate" : "distinct",
      w.summary ? w.count : 1, w.duration_minutes, w.kcal, w.distance_km, ride);
  }
  for (const r of rides) add(rideType, r.start, false, "strava", matched.has(r) ? "matched" : "distinct",
    1, r.moving, r.kcal, r.km, r);

  return { sessions, metrics: dailyTotals(sessions,history), cycling, noRides: !cycling.length && history.workout_count === 0 ? ["daily_history"] : [] };
}

export function cyclingStats(days: SportDay[]) {
  const entries = days.flatMap(d => d.cycling);
  const known = entries.filter(e => e.session.match !== "possible_duplicate");
  const rides = known.map(e => e.ride);
  const base = totals(rides);
  const ambiguous = entries.length - known.length;
  const emptySource = days.flatMap(d => d.noRides);
  const metrics = {} as Record<RideKey, Aggregate>;
  function stat(key: RideKey, field: (e: RideEntry) => number | null, value: number | null, method: string, additive = false) {
    const valid = known.filter(e => field(e) != null);
    const observedZero = !entries.length && emptySource.length > 0 && additive;
    const m = measure(ambiguous ? null : observedZero ? 0 : value, rideUnits[key],
      observedZero ? emptySource : valid.map(e => e.session.source), method);
    metrics[key] = { ...m, ...coverage(ambiguous ? 0 : valid.length, entries.length) };
  }
  const counts = known.map(e => e.session.metrics.workout_count.value);
  stat("ride_count", e => e.session.metrics.workout_count.value,
    counts.length && counts.every(n => n != null) ? counts.reduce<number>((s,n) => s + n!, 0) : null, "recorded_rides", true);
  stat("ride_km", e => e.ride.km, base.km, "sum_of_observed_km", true);
  stat("ride_minutes", e => e.ride.moving, base.moving, "sum_strava_moving_or_health_session_minutes", true);
  stat("ride_speed", e => e.ride.km != null && (e.ride.moving ?? 0) > 0 ? e.ride.km : null,
    base.speed, "60 * paired_distance_km / paired_minutes");
  stat("ride_ascent", e => e.ride.ascent, base.ascent, "sum_of_observed_ascent", true);
  stat("ride_kcal", e => e.ride.kcal, base.kcal, "sum_of_observed_kcal", true);
  const peaks = rides.flatMap(r => r.peak == null ? [] : [r.peak]);
  stat("ride_peak", e => e.ride.peak, peaks.length ? Math.max(...peaks) : null, "maximum_recorded_peak");
  stat("ride_hr", e => e.ride.hr, mean(rides.flatMap(r => r.hr == null ? [] : [r.hr])), "mean_of_reported_session_means");
  stat("ride_cadence", e => e.ride.cadence, mean(rides.flatMap(r => r.cadence == null ? [] : [r.cadence])), "mean_of_reported_session_means");
  return { metrics, possibleDuplicates: ambiguous };
}
