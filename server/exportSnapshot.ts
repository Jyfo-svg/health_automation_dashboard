import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { hasDemo, records } from "./db";

export function exportSnapshot() {
  const rows = records("0001-01-01", "9999-12-31");
  const outDir = resolve("public/data");
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, "health-snapshot.json");
  const payload = {
    exportedAt: new Date().toISOString(),
    hasDemo: hasDemo(),
    records: rows,
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  return { outPath, count: rows.length, exportedAt: payload.exportedAt };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const res = exportSnapshot();
  console.log(`已导出 ${res.count} 天健康数据快照 -> ${res.outPath}`);
}
