import { DatabaseSync } from "node:sqlite";

// Windows Task Scheduler owns the timer. The OS releases this SQLite
// transaction even if the collector crashes. Never lock the health DB for ADB I/O.
export function acquireDevice(path: string) {
  const lease = new DatabaseSync(path === ":memory:" ? path : path + ".device-lock");
  try {
    lease.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE");
    return () => lease.close();
  } catch {
    lease.close();
    throw Error("已有采集进程占用设备");
  }
}
