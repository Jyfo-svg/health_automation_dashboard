import { AdbClient, sleep, type UiNode } from "./adbClient";
import {
  labels,
  collectedSport,
  parsePage,
  parseWorkoutDetail,
  parseWorkouts,
  uiDate,
} from "./huaweiParser";
import { db, settings, transaction, upsert } from "../db";
import { publishSnapshotToGitHub } from "../publish-pages";
import { day, validDate, type Table } from "../../src/types/health";
let running = false;
export async function withDevice<T>(operation: () => Promise<T>) {
  if (running) throw Error("设备正在执行任务，请稍后再试");
  running = true;
  try {
    return await operation();
  } finally {
    running = false;
  }
}
const cards = [
  ["sleep", "daily_sleep", /^(睡眠监测|睡眠)(?:$|\s|\d)/],
  ["heart", "daily_heart_rate", /^(心脏健康|心率)(?:$|\s|\d)/],
  ["workout", "workouts", /^(运动记录|锻炼记录)(?:$|\s|\d)/],
  [
    "diet",
    "daily_diet",
    /^(饮食记录|饮食|热量缺口|饮食日记|体重管理)(?:$|\s|\d)/,
  ],
] as const;
export function startSync(trigger: "manual" | "scheduled", publish = publishSnapshotToGitHub) {
  if (running) throw Error("已有同步任务正在运行");
  const id = Number(
    db
      .prepare(
        "INSERT INTO sync_logs(started_at,status,trigger_type,summary,details) VALUES(?,'running',?,'正在连接模拟器','')",
      )
      .run(new Date().toISOString(), trigger).lastInsertRowid,
  );
  running = true;
  void collect(id, publish).finally(() => {
    running = false;
  });
  return id;
}
async function collect(id: number, publish: typeof publishSnapshotToGitHub) {
  const client = new AdbClient(settings()),
    notes: string[] = [],
    pending: {
      table: Table;
      date: string;
      data: Record<string, string | number>;
    }[] = [];
  let launched = false,
    failed = false,
    missing = 0;
  const note = (s: string) => {
    notes.push(s);
    db.prepare("UPDATE sync_logs SET summary=?,details=? WHERE id=?").run(
      s,
      notes.join("\n"),
      id,
    );
  };
  const screen = async () => {
    const nodes = (await client.nodes()).filter(
      (n) => n.package === "com.huawei.health",
    );
    if (!nodes.length) throw Error("前台未显示华为运动健康");
    return nodes;
  };
  const find = (ns: UiNode[], r: RegExp) =>
    ns.find((n) => labels(n).some((t) => r.test(t.trim())));
  const topBack = (ns: UiNode[]) =>
    ns.find(
      (n) =>
        n.centerX < 300 &&
        n.centerY < 320 &&
        labels(n).some((t) => /^(返回|向上导航|Navigate up)$/i.test(t.trim())),
    );
  const findHomeTab = (ns: UiNode[]) =>
    ns
      .filter((n) =>
        labels(n).some((text) => /^(健康|今日)$/.test(text.trim())),
      )
      .sort(
        (a, b) =>
          Number(b.resourceId.endsWith(":id/content")) -
            Number(a.resourceId.endsWith(":id/content")) ||
          b.centerY - a.centerY,
      )[0];
  const isHome = (ns: UiNode[]) => Boolean(findHomeTab(ns)) && !topBack(ns);
  const dismissPopup = (ns: UiNode[]) =>
    ns.find((n) =>
      labels(n).some((t) =>
        /^(以后再说|暂不更新|稍后再说|跳过|关闭|取消|我知道了|暂不开启)$/.test(
          t.trim(),
        ),
      ),
    );
  const returnToHome = async (): Promise<UiNode[]> => {
    for (let step = 0; step < 6; step++) {
      let cur: UiNode[] = [];
      if (step > 0) {
        try {
          cur = await screen();
          if (isHome(cur)) return cur;
        } catch {
          break;
        }
      }
      const popup = step > 0 ? dismissPopup(cur) : undefined;
      const backBtn = step > 0 ? topBack(cur) : undefined;
      if (popup) {
        await client.tap(popup);
      } else if (backBtn && step % 2 === 1) {
        await client.tap(backBtn);
      } else {
        await client.back();
      }
      await sleep(750);
      try {
        const after = await screen();
        if (isHome(after)) return after;
      } catch {
        break;
      }
    }
    // Cold-restart Huawei Health cleanly if still blocked by a modal/nested view
    await client.shell("am", "force-stop", "com.huawei.health");
    await sleep(600);
    await client.shell("monkey", "-p", "com.huawei.health", "1");
    await sleep(2800);
    for (let retry = 0; retry < 3; retry++) {
      const cur = await screen();
      if (isHome(cur)) return cur;
      const popup = dismissPopup(cur);
      const backBtn = topBack(cur);
      if (popup) await client.tap(popup);
      else if (backBtn) await client.tap(backBtn);
      else await client.back();
      await sleep(750);
    }
    return await screen();
  };
  try {
    note("1/7 · 连接 MuMu");
    const status = await client.status();
    if (!status.online) {
      if (!client.config.autoLaunchEmulator)
        throw Error("ADB 离线，自动启动已关闭");
      await client.power("launch_player");
      launched = true;
    }
    await client.waitBoot();
    note("2/7 · 打开健康首页并刷新");
    await client.shell("monkey", "-p", "com.huawei.health", "1");
    await sleep(1800);
    let ns = await screen();
    if (!isHome(ns)) ns = await returnToHome();
    const tab = findHomeTab(ns);
    if (!tab)
      throw Error("未找到「今日」或「健康」首页标签，请返回运动健康主界面");
    await client.tap(tab);
    await sleep(500);
    await client.swipe(true);
    await sleep(2000);
    let signature = "";
    for (let attempt = 0; attempt < 12; attempt++) {
      ns = await screen();
      const content = ns.flatMap(labels).join("|");
      if (!/正在刷新|正在同步|同步中…/.test(content) && content === signature)
        break;
      if (attempt === 11)
        throw Error("刷新未稳定，请检查健康 App 的云同步状态");
      signature = content;
      await sleep(700);
    }
    const date = day(),
      activity = parsePage("activity", ns);
    note("3/7 · 读取今日活动");
    if (Object.keys(activity).length)
      pending.push({ table: "daily_activity", date, data: activity });
    else {
      missing++;
      note("首页未识别活动数据");
    }
    for (const [index, [kind, table, pattern]] of cards.entries()) {
      note(index + 4 + "/7 · " + ["睡眠", "心率", "运动记录", "饮食"][index]);
      ns = await screen();
      if (!isHome(ns)) ns = await returnToHome();
      if (!isHome(ns))
        throw Error("未能退回运动健康首页，已停止滑动以防在二级页面误操作");
      const findCard = (nodes: UiNode[]) =>
        (kind === "diet"
          ? nodes.find(
              (n) =>
                n.text.trim() === "体重管理" &&
                n.resourceId.endsWith(":id/function_set_items_title"),
            )
          : undefined) ??
        nodes.find(
          (n) =>
            n.resourceId.endsWith(":id/function_set_items_title") &&
            labels(n).some((text) => pattern.test(text.trim())),
        ) ??
        find(nodes, pattern);
      let card = findCard(ns);
      let scrolledDown = 0;
      let prevSig = ns.flatMap(labels).join("|");
      for (let scroll = 0; !card && scroll < 6; scroll++) {
        await client.swipe(false);
        scrolledDown++;
        await sleep(500);
        ns = await screen();
        if (!isHome(ns)) {
          ns = await returnToHome();
          break;
        }
        card = findCard(ns);
        const sig = ns.flatMap(labels).join("|");
        if (sig === prevSig) break;
        prevSig = sig;
      }
      if (!card && scrolledDown > 0) {
        prevSig = ns.flatMap(labels).join("|");
        for (let up = 0; !card && up < scrolledDown + 1; up++) {
          if (ns.some((n) => n.resourceId.endsWith(":id/step_text"))) break;
          await client.swipe(true);
          await sleep(500);
          ns = await screen();
          if (!isHome(ns)) {
            ns = await returnToHome();
            break;
          }
          card = findCard(ns);
          const sig = ns.flatMap(labels).join("|");
          if (sig === prevSig) break;
          prevSig = sig;
        }
      }
      if (!card) {
        missing++;
        note(
          "未找到卡片 " +
            table +
            "；当前页面节点：" +
            ns.flatMap(labels).filter(Boolean).slice(0, 25).join("、"),
        );
        continue;
      }
      await client.tap(card);
      await sleep(1400);
      let detail = await screen();
      if (isHome(detail)) {
        await sleep(1200);
        detail = await screen();
      }
      if (isHome(detail)) {
        await client.tap(card);
        await sleep(1800);
        detail = await screen();
      }
      if (isHome(detail)) {
        missing++;
        note("卡片未打开 " + table + "，已跳过继续采集其余项目");
        continue;
      }
      try {
        const extra: Record<string, string | number> = {};
        if (kind === "sleep") {
          Object.assign(extra, parsePage("sleep", detail));
          let more = find(detail, /^(更多分析|展开详情|展开)$/);
          for (let scroll = 0; !more && scroll < 3; scroll++) {
            await client.swipe(false);
            await sleep(350);
            detail = await screen();
            more = find(detail, /^(更多分析|展开详情|展开)$/);
          }
          if (more) {
            await client.tap(more);
            await sleep(500);
            detail = await screen();
          }
          Object.assign(extra, parsePage("sleep", detail));
          const expand = find(detail, /^(展开详情|展开)$/);
          if (expand) {
            await client.tap(expand);
            await sleep(500);
            detail = await screen();
            Object.assign(extra, parsePage("sleep", detail));
          }
          if (extra.sleep_hrv === undefined || extra.breathing_quality === undefined) {
            await client.swipe(false);
            await sleep(350);
            detail = await screen();
            Object.assign(extra, parsePage("sleep", detail));
          }
        }
        if (kind === "heart") {
          Object.assign(extra, parsePage("heart", detail));
          let all = find(detail, /^查看全部心率数据$/);
          for (let scroll = 0; !all && scroll < 2; scroll++) {
            await client.swipe(false);
            await sleep(400);
            detail = await screen();
            all = find(detail, /^查看全部心率数据$/);
          }
          if (all) {
            Object.assign(extra, parsePage("heart", detail));
            await client.tap(all);
            await sleep(800);
            for (let attempt = 0; attempt < 6; attempt++) {
              detail = await screen();
              if (parsePage("heart", detail).resting_bpm !== undefined) break;
              await sleep(500);
            }
          }
        }
        if (kind === "diet" && card.text.trim() === "体重管理") {
          let diary = find(detail, /^(饮食记录|饮食日记|饮食|热量缺口)$/);
          for (let attempt = 0; !diary && attempt < 4; attempt++) {
            if (attempt === 2) await client.swipe(false);
            await sleep(800);
            detail = await screen();
            diary = find(detail, /^(饮食记录|饮食日记|饮食|热量缺口)$/);
          }
          if (diary) {
            await client.tap(diary);
          } else {
            note("体重管理页未找到饮食记录入口");
          }
        }
        if (kind === "diet") {
          note("等待饮食记录加载");
          for (let attempt = 0; attempt < 20; attempt++) {
            await sleep(1000);
            detail = await screen();
            const values = parsePage("diet", detail);
            if (
              ["intake_kcal", "carbs_g", "protein_g", "fat_g"].every(
                (field) => values[field] !== undefined,
              )
            )
              break;
            if (attempt === 19)
              note(
                "饮食记录等待 20 秒后仍缺少摄入热量或三大营养素，已识别：" +
                  Object.keys(values).join("、"),
              );
          }
        }
        const before = pending.length;
        if (kind === "workout") {
          let workoutRows = parseWorkouts(detail, date);
          const direct = parseWorkoutDetail(detail);
          if (direct) workoutRows.push(direct);
          if (!workoutRows.length) {
            let entry = detail.find(
              (n) =>
                labels(n).some((t) => collectedSport(t)) &&
                !n.resourceId.endsWith(":id/action_bar_title"),
            );
            for (let attempt = 0; !workoutRows.length && !entry && attempt < 4; attempt++) {
              if (attempt === 2) await client.swipe(false);
              await sleep(800);
              detail = await screen();
              workoutRows = parseWorkouts(detail, date);
              const retryDirect = parseWorkoutDetail(detail);
              if (retryDirect) workoutRows.push(retryDirect);
              if (!workoutRows.length) {
                entry = detail.find(
                  (n) =>
                    labels(n).some((t) => collectedSport(t)) &&
                    !n.resourceId.endsWith(":id/action_bar_title"),
                );
              }
            }
            if (!workoutRows.length && entry) {
              await client.tap(entry);
              await sleep(1100);
              const trackNodes = await screen();
              let mergedNodes = trackNodes;
              const detailTab = find(trackNodes, /^详情$/);
              if (detailTab) {
                await client.tap(detailTab);
                await sleep(800);
                mergedNodes = [...trackNodes, ...(await screen())];
              }
              const selected = parseWorkoutDetail(mergedNodes);
              if (selected) workoutRows.push(selected);
              else {
                note(
                  "运动详情页未识别日期/项目，可见文本：" +
                    trackNodes.flatMap(labels).filter(Boolean).slice(0, 20).join("、"),
                );
              }
              await client.back();
              await sleep(450);
            }
          } else {
            // If today's workout from list view lacks kcal or avg_bpm, tap it to enrich from Detail tab
            const incompleteToday = workoutRows.find(
              (r) => r.date === date && (r.data.kcal == null || r.data.avg_bpm == null),
            );
            const entry = incompleteToday
              ? detail.find(
                  (n) =>
                    labels(n).some((t) => collectedSport(t)) &&
                    !n.resourceId.endsWith(":id/action_bar_title"),
                )
              : undefined;
            if (incompleteToday && entry) {
              await client.tap(entry);
              await sleep(1100);
              const trackNodes = await screen();
              let mergedNodes = trackNodes;
              const detailTab = find(trackNodes, /^详情$/);
              if (detailTab) {
                await client.tap(detailTab);
                await sleep(800);
                mergedNodes = [...trackNodes, ...(await screen())];
              }
              const enriched = parseWorkoutDetail(mergedNodes);
              if (enriched && enriched.date === incompleteToday.date) {
                incompleteToday.data = { ...incompleteToday.data, ...enriched.data };
              }
              await client.back();
              await sleep(450);
            }
          }
          if (workoutRows.length) {
            note(
              "运动记录：" +
                workoutRows.map((r) => `${r.date} ${r.data.start_time ?? ""} ${r.data.type}`).join("；"),
            );
          } else {
            note(
              "运动记录页未识别到条目，可见文本：" +
                detail.flatMap(labels).filter(Boolean).slice(0, 25).join("、"),
            );
          }
          pending.push(...workoutRows.map((r) => ({ ...r, table })));
        } else {
          const data = { ...extra, ...parsePage(kind, detail) },
            words = detail.flatMap(labels);
          if (["diet", "sleep", "heart"].includes(kind)) {
            note(
              ["diet", "sleep", "heart"].indexOf(kind) === 0
                ? "饮食字段：" + Object.keys(data).join("、")
                : kind + " 字段：" + Object.keys(data).join("、"),
            );
          }
          const dated = [
            ...new Set(
              words.map((w) => uiDate(w, date)).filter((d): d is string => !!d),
            ),
          ];
          const recordDate = dated.length > 1 ? "" : (dated[0] ?? date);
          if (!recordDate) note("页面显示多个日期，已跳过日期归属不明确的记录");
          if (Object.keys(data).length && validDate(recordDate)) {
            if (kind === "diet" && data.intake_kcal === undefined) {
              missing++;
              note("饮食记录缺少总摄入热量");
            }
            if (kind === "sleep" && data.score === undefined) {
              missing++;
              note("睡眠记录缺少评分");
            }
            if (kind === "heart" && data.resting_bpm === undefined) {
              missing++;
              note("心率记录缺少静息心率");
            }
            pending.push({ table, date: recordDate, data });
          }
          if (kind === "diet" && validDate(recordDate)) {
            const consumption = parsePage("activity", detail).total_kcal;
            if (typeof consumption === "number")
              pending.push({
                table: "daily_activity",
                date: recordDate,
                data: { total_kcal: consumption },
              });
          }
        }
        if (pending.length === before && kind !== "workout") {
          missing++;
          note("当前页面无可识别记录 " + table);
        }
      } finally {
        await returnToHome();
      }
    }
    if (!pending.length) throw Error("未识别任何数据，请使用屏幕嗅探检查页面");
    transaction(() =>
      pending.forEach((r) => upsert(r.table, r.date, r.data, "adb")),
    );
    const publication = publish();
    note(publication.message);
    note(
      "已写入 " +
        pending.length +
        " 条记录" +
        (missing ? "，有 " + missing + " 项未采集" : ""),
    );
  } catch (e) {
    failed = true;
    note(String(e));
  } finally {
    if (launched && client.config.autoCloseEmulator)
      try {
        await client.power("shutdown_player");
      } catch (e) {
        failed = true;
        note("关闭模拟器失败 " + String(e));
      }
    db.prepare("UPDATE sync_logs SET status=?,finished_at=? WHERE id=?").run(
      failed ? "error" : "success",
      new Date().toISOString(),
      id,
    );
  }
}
