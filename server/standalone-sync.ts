import { appendFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { root } from "./paths";
import { AdbClient } from "./collector/adbClient";
import { acquireDevice } from "./scheduler";
import { db, dbPath, settings, logs } from "./db";
import { startSync } from "./collector/syncRunner";

function appendLog(line: string) {
  mkdirSync(resolve(root,"data"), { recursive: true });
  appendFileSync(
    resolve(root,"data/auto-sync.log"),
    `[${new Date().toLocaleString("zh-CN")}] ${line}\n`,
    "utf8",
  );
}

async function main() {
  if (process.argv.includes("--check")) {
    const release = acquireDevice(dbPath);
    try {
      const client = new AdbClient(settings());
      if (!client.manager) throw Error("MuMuManager 未找到");
      await client.run(client.adb,["version"]);
      db.exec("BEGIN IMMEDIATE; ROLLBACK");
      appendLog("预检通过，未启动模拟器或采集");
      console.log("PASS ADB, MuMu, DB write lock and local log");
    } finally { release(); db.close(); }
    return;
  }
  appendLog("开始执行每日免维护自动同步任务...");
  const id = startSync("scheduled");
  for (let i = 0; i < 600; i++) {
    const row = logs().find((r) => r.id === id);
    if (row && row.status !== "running") {
      appendLog(`同步结束 [${row.status}]: ${row.summary}`);
      if (row.status === "error") {
        console.error("采集失败，请检查本机同步日志");
        process.exitCode = 1;
      }
      db.close();
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  appendLog("同步超时（10分钟未完成）");
  process.exit(1);
}

main().catch((e) => {
  console.error("预检或运行失败", e instanceof Error ? e.message : "");
  appendLog(`异常退出: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
