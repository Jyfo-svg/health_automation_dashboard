import type { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { byStart, type Ride } from "../src/utils/cycling";
import { publicRide } from "./strava";

const path = "public/data/cycling-snapshot.json";
export function rideSnapshot(db: DatabaseSync) {
  const published: Ride[] = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).rides : [];
  const rides = new Map(published.map((r) => [r.id, r]));
  for (const row of db.prepare("SELECT payload FROM strava_rides").all()) {
    const ride = publicRide(JSON.parse(String(row.payload)));
    rides.set(ride.id, ride);
  }
  return [...rides.values()].sort(byStart);
}
export function exportRides(db: DatabaseSync) {
  const rides = rideSnapshot(db);
  if (!rides.length) return;
  const text = '{"schemaVersion":1,"rides":[\n' + rides.map((r) => JSON.stringify(r)).join(",\n") + "\n]}\n";
  if (existsSync(path) && readFileSync(path, "utf8").replaceAll("\r\n", "\n") === text) return;
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
