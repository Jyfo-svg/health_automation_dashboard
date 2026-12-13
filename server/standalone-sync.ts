import { appendFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { db, logs } from "./db";
import { startSync } from "./collector/syncRunner";

function appendLog(line: string) {
  mkdirSync(resolve("data"), { recursive: true });
  appendFileSync(
    resolve("data/auto-sync.log"),
    `[${new Date().toLocaleString("zh-CN")}] ${line}\n`,
    "utf8",
  );
}

async function main() {
  appendLog("开始执行每日免维护自动同步任务...");
  const id = startSync("scheduled");
  for (let i = 0; i < 600; i++) {
    const row = logs().find((r) => r.id === id);
    if (row && row.status !== "running") {
      appendLog(`同步结束 [${row.status}]: ${row.summary}`);
      if (row.status === "error") {
        appendLog(row.details);
        process.exitCode = 1;
      }
      db.close();
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  appendLog("同步超时（10分钟未完成）");
  process.exitCode = 1;
  db.close();
}

main().catch((e) => {
  appendLog(`异常退出: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
