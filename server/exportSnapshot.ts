import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { Daily } from "../src/types/health";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { db, records, restoreSnapshot, snapshotPath, transaction } from "./db";
import { exportRides } from "./rides";
import { dailyTables } from "./history";

export function exportSnapshot() {
  const outPath = resolve(snapshotPath);
  mkdirSync(resolve("public/data"), { recursive: true });
  exportRides(db);
  return transaction(() => {
    const previous = existsSync(outPath) ? JSON.parse(readFileSync(outPath,"utf8")) : undefined;
    if (previous) restoreSnapshot(previous.records);
    // ALTER TABLE and a fresh database can yield different key orders.
    const prior = new Map<string, Daily>(previous?.records.map((d: Daily) => [d.date,d]));
    const rows = records("0001-01-01", "9999-12-31").map(day => {
      const old = prior.get(day.date);
      return old && isDeepStrictEqual(old, JSON.parse(JSON.stringify(day))) ? old : day;
    });
    const hasDemo = rows.some(d => dailyTables.some(t => d[t]?.source === "demo") || d.workouts.some(w => w.source === "demo"));
    if (previous?.schemaVersion === 2 && previous.hasDemo === hasDemo && JSON.stringify(previous.records) === JSON.stringify(rows))
      return {outPath, count: rows.length, exportedAt: previous.exportedAt};
    const exportedAt = new Date().toISOString();
    const tmp = outPath + "." + process.pid + ".tmp";
    // One day per line keeps daily Git diffs local to the changed dates.
    const header = JSON.stringify({schemaVersion: 2, exportedAt, hasDemo}).slice(0,-1);
    writeFileSync(tmp, header + ',"records":[\n' + rows.map(d => JSON.stringify(d)).join(",\n") + "\n]}\n", "utf8");
    renameSync(tmp,outPath);
    return { outPath, count: rows.length, exportedAt };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = exportSnapshot();
  console.log(`已导出 ${res.count} 天健康数据快照 -> ${res.outPath}`);
}
