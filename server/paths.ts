import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { DatabaseSync } from "node:sqlite";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const snapshotPath = join(root,"public/data/health-snapshot.json");
export const cyclingPath = join(root,"public/data/cycling-snapshot.json");
export function healthPath() {
  const config = join(root,".env.health.local");
  const configured = existsSync(config) ? parseEnv(readFileSync(config,"utf8")).HEALTH_DB : undefined;
  const path = process.env.HEALTH_DB ?? configured;
  if (process.env.HEALTH_TEST_DB === "1" && process.env.HEALTH_DB === ":memory:" && path === ":memory:") return path;
  if (!path || !isAbsolute(path) || !existsSync(path) || !statSync(path).isFile())
    throw Error("HEALTH_DB 必须指向已存在的数据库绝对路径");
  const resolved = realpathSync(path);
  if (process.env.HEALTH_TEST_DB !== "1") {
    if (configured !== undefined && (!isAbsolute(configured) || realpathSync(configured) !== resolved))
      throw Error("HEALTH_DB 与本机配置不一致");
    const probe = new DatabaseSync(resolved,{readOnly:true});
    try {
      for (const table of ["daily_sleep","daily_activity","daily_diet","daily_heart_rate","workouts","daily_history","huawei_sessions","strava_rides","settings","sync_logs"])
        probe.prepare("SELECT 1 FROM "+table+" LIMIT 0").all();
    } finally { probe.close(); }
    console.info("[local] HEALTH_DB",resolved,"schema OK");
  }
  return resolved;
}
