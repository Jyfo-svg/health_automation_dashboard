import cron, { type ScheduledTask } from "node-cron";
import { settings } from "./db";
import { startSync } from "./collector/syncRunner";
let task: ScheduledTask | undefined;
export function reload() {
  const s = settings();
  task?.destroy();
  task = undefined;
  if (s.cronEnabled)
    task = cron.schedule(s.cronExpression, () => {
      try {
        startSync("scheduled");
      } catch (e) {
        console.error(String(e));
      }
    });
}
