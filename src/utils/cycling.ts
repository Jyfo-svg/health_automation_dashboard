import { day, type Fields } from "../types/health";

export interface Ride {
  id: string;
  date: string;
  start: string;
  km: number | null;
  moving: number | null;
  elapsed: number | null;
  speed: number | null;
  peak: number | null;
  ascent: number | null;
  kcal: number | null;
  hr: number | null;
  maxHr: number | null;
  cadence: number | null;
}
export function byStart(a: Ride, b: Ride) {
  return a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id);
}
export function grouped<T extends {date: string}>(rides: T[], grain = "day") {
  const groups = new Map<string, T[]>();
  for (const r of rides) {
    const d = new Date(r.date + "T12:00:00");
    const key =
      grain === "month" ? r.date.slice(0, 7) : grain === "week" ? day(-((d.getDay() + 6) % 7), d) : r.date;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  return groups;
}
export function totals(rides: Ride[]) {
  function sum(key: "moving" | "km" | "kcal" | "ascent") {
    const values = rides.flatMap((r) => (r[key] == null ? [] : [r[key]]));
    return values.length ? values.reduce((s, n) => s + n, 0) : null;
  }
  let km = 0,
    minutes = 0;
  for (const r of rides)
    if (r.km != null && r.moving != null && r.moving > 0) {
      km += r.km;
      minutes += r.moving;
    }
  return {
    count: rides.length,
    km: sum("km"),
    moving: sum("moving"),
    ascent: sum("ascent"),
    kcal: sum("kcal"),
    speed: minutes ? (60 * km) / minutes : null,
  };
}
export function sameSession(w: Fields<"workouts">, r: Ride) {
  if (!w.start_time || w.duration_minutes == null || w.distance_km == null || r.km == null) return false;
  const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return (
    Math.abs(minutes(w.start_time) - minutes(r.start)) <= 2 &&
    Math.abs(w.distance_km - r.km) <= Math.max(0.1, r.km * 0.02) &&
    [r.moving, r.elapsed].some((t) => t != null && Math.abs(w.duration_minutes! - t) <= Math.max(2, t * 0.05))
  );
}
