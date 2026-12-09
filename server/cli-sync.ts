import type { Log } from "../src/types/health";
const base = "http://127.0.0.1:" + (process.env.PORT ?? 3001);
try {
  const result = await fetch(base + "/api/sync/trigger", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const job = await result.json();
  if (!result.ok) throw Error(job.error);
  for (;;) {
    const logs = (await (await fetch(base + "/api/sync/logs")).json()) as Log[];
    const log = logs.find((r) => r.id === job.id);
    if (!log) throw Error("找不到任务日志");
    if (log.status !== "running") {
      console.log(log.details);
      process.exitCode = Number(log.status === "error");
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
} catch (e) {
  console.error("同步失败，请检查本地服务和设备。", String(e));
  process.exitCode = 1;
}
