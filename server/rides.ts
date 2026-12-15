import type { DatabaseSync } from "node:sqlite";
import { byStart } from "../src/utils/cycling";
import { publicRide } from "./strava";

export function rideSnapshot(db: DatabaseSync) {
  return db.prepare("SELECT payload FROM strava_rides").all()
    .map(row => publicRide(JSON.parse(String(row.payload)))).sort(byStart);
}
