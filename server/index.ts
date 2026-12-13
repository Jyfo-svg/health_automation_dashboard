import { rideSnapshot } from "./rides";
import express from "express";
import cors from "cors";
import cron from "node-cron";
import { resolve } from "node:path";
import {
  clearDemo,
  db,
  hasDemo,
  logs,
  putSetting,
  records,
  settings,
  transaction,
  upsert,
} from "./db";
import { seedDemo } from "./seedDemo";
import { reload } from "./scheduler";
import { AdbClient } from "./collector/adbClient";
import { startSync, withDevice } from "./collector/syncRunner";
import { defaults, validDate, type Settings } from "../src/types/health";
const app = express();
app.use(
  "/api",
  (req, res, next) => {
    const origin = req.get("origin");
    if (
      origin &&
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname) &&
      new URL(origin).host !== req.get("host")
    )
      return void res.status(403).json({ error: "仅允许本地应用访问" });
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !req.is("application/json")
    )
      return void res.status(415).json({ error: "需要 JSON 请求" });
    next();
  },
  cors({ origin: true }),
  express.json({ limit: "32kb" }),
);
app.get("/api/health", (_, res) => res.json({ ok: true, hasDemo: hasDemo() }));
app.get("/api/rides", (_,res) => res.json(rideSnapshot(db)));
app.get("/api/records", (req, res) => {
  const { start = "0001-01-01", end = "9999-12-31" } = req.query;
  if (!validDate(start) || !validDate(end) || start > end)
    throw Error("日期区间无效");
  res.json(records(start, end));
});
app.post("/api/records/manual", (req, res) => {
  const { date, table, data } = req.body;
  upsert(table, date, data, "manual");
  res.json({ ok: true });
});
app.post("/api/demo/seed", (_, res) => {
  seedDemo();
  res.json({ ok: true });
});
app.post("/api/demo/clear", (_, res) => {
  transaction(clearDemo);
  res.json({ ok: true });
});
app.get("/api/settings", (_, res) => res.json(settings()));
app.put("/api/settings", (req, res) => {
  const s: Settings = { ...settings(), ...req.body };
  for (const [k, v] of Object.entries(s))
    if (
      !Object.hasOwn(defaults, k) ||
      typeof v !== typeof defaults[k as keyof Settings]
    )
      throw Error("配置项无效");
  if (
    !cron.validate(s.cronExpression) ||
    !/^127\.0\.0\.1:\d{1,5}$/.test(s.adbAddress) ||
    +s.adbAddress.split(":")[1] < 1 ||
    +s.adbAddress.split(":")[1] > 65535 ||
    !Number.isSafeInteger(s.mumuInstanceIndex) ||
    s.mumuInstanceIndex < 0
  )
    throw Error("请检查 Cron、实例编号和本地 ADB 地址");
  transaction(() => Object.entries(s).forEach(([k, v]) => putSetting(k, v)));
  reload();
  res.json(s);
});
app.get("/api/emulator/status", async (_, res) =>
  res.json(await new AdbClient(settings()).status()),
);
app.get("/api/emulator/inspect", async (_, res) => {
  res.json(
    await withDevice(async () => {
      const c = new AdbClient(settings());
      await c.connect();
      return (await c.nodes()).filter((n) => n.text || n.description);
    }),
  );
});
app.post("/api/emulator/power", async (req, res) => {
  const action = req.body?.action;
  if (action !== "launch_player" && action !== "shutdown_player")
    throw Error("未知模拟器操作");
  await withDevice(async () => {
    const client = new AdbClient(settings());
    await client.power(action);
    if (action === "launch_player") await client.waitBoot();
  });
  res.json({ ok: true });
});
app.post("/api/sync/trigger", (_, res) => {
  try {
    res.status(202).json({ id: startSync("manual") });
  } catch (e) {
    res.status(409).json({ error: String(e) });
  }
});
app.get("/api/sync/logs", (_, res) => res.json(logs()));
app.use("/api", (_, res) => res.status(404).json({ error: "接口不存在" }));
app.use(express.static(resolve("dist")));
app.get("/{*page}", (_, res) => res.sendFile(resolve("dist/index.html")));
app.use(((err, _req, res, _next) =>
  res.status(400).json({ error: err.message })) as express.ErrorRequestHandler);
app.listen(
  Number(process.env.PORT ?? 3001),
  process.env.HOST ?? "127.0.0.1",
  () => {
    db.exec(
      "UPDATE sync_logs SET status='error',summary='服务中断',finished_at=CURRENT_TIMESTAMP WHERE status='running'",
    );
    seedDemo(true);
    reload();
    console.log("Health Studio listening on " + (process.env.PORT ?? 3001));
  },
);
