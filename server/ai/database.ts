import { healthPath } from "../paths";
import { DatabaseSync } from "node:sqlite";
import { readRecords } from "../readRecords";
import { publicRide } from "../strava";
import { byStart } from "../../src/utils/cycling";
import { ToolError, type Range } from "./types";

// The handle is private. Callers can only request bounded health-domain reads.
export class HealthReader {
  #db: DatabaseSync;
  constructor(path = healthPath()) {
    this.#db = new DatabaseSync(path, { readOnly: true });
    this.#db.exec("PRAGMA query_only=ON");
  }
  snapshot<T>(read: () => T): T {
    try {
      this.#db.exec("BEGIN");
    } catch {
      throw new ToolError("database_error");
    }
    try {
      const result = read();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      if (error instanceof ToolError) throw error;
      throw new ToolError("database_error");
    }
  }
  load({ start, end }: Range) {
    const days = readRecords(this.#db, start, end, false);
    const rides = this.#db.prepare(
      "SELECT payload FROM strava_rides WHERE json_extract(payload,'$.date') BETWEEN ? AND ?"
    ).all(start, end).map(row => publicRide(JSON.parse(String(row.payload)))).sort(byStart);
    return { days, rides };
  }
  close() { this.#db.close(); }
}
