import assert from "node:assert/strict";
import { AdbClient, decode } from "./collector/adbClient";
import {
  parsePage,
  parseWorkoutDetail,
  parseWorkouts,
  uiDate,
} from "./collector/huaweiParser";
import {
  aggregate,
  compare,
  correlation,
  flatten,
} from "../src/utils/analytics";
import { day } from "../src/types/health";
process.env.HEALTH_TEST_DB = "1";
process.env.HEALTH_DB = ":memory:";
const { upsert, records, clearDemo, transaction, db, settings, putSetting } =
  await import("./db");
const { seedDemo } = await import("./seedDemo");
type Pair = [string, string];
const workoutDetailNodes = [
  ["自由训练", "action_bar_title", 90],
  ["2026年12月8日 下午4:30", "track_detail_showtime", 271],
  ["总消耗热量 491 千卡", "track_detail_show_speed", 360],
  ["运动时间", "label", 481],
  ["01:15:18", "value", 522],
  ["平均心率", "label", 603],
  ["123", "value", 644],
].map(([text, id, y]) => ({
  text: String(text),
  description: "",
  resourceId: "com.huawei.health:id/" + id,
  package: "com.huawei.health",
  bounds: "[0,0][100,100]",
  centerX: id === "value" ? 200 : 100,
  centerY: Number(y),
}));
assert.deepEqual(parseWorkoutDetail(workoutDetailNodes), {
  date: "2026-12-08",
  data: {
    type: "力量训练",
    start_time: "16:30",
    duration_minutes: 75.3,
    kcal: 491,
    avg_bpm: 123,
  },
});
function fixture(rows: Pair[], decoys: Pair[] = []) {
  const xmlNode = (s: string, x: number, y: number, desc = false) =>
    '<node text="' +
    (desc ? "" : s) +
    '" content-desc="' +
    (desc ? s : "") +
    '" resource-id="hw:value" bounds="[' +
    x +
    "," +
    y +
    "][" +
    (x + 80) +
    "," +
    (y + 30) +
    ']"/>';
  return decode(
    '<hierarchy><node bounds="[0,0][800,2000]">' +
      rows
        .map(
          ([l, v], i) =>
            xmlNode(l, 20, i * 150) + xmlNode(v, 160, i * 150, true),
        )
        .join("") +
      decoys.map(([s, y]) => xmlNode(s, 30, +y)).join("") +
      "</node></hierarchy>",
  );
}
const activity = {
  steps: 8731,
  distance_km: 6.14,
  active_kcal: 382,
  total_kcal: 2091,
  active_minutes: 43,
  standing_hours: 11,
};
assert.deepEqual(
  parsePage(
    "activity",
    fixture(
      [
        ["步数", "8,731步"],
        ["距离", "6.14公里"],
        ["活动热量", "382千卡"],
        ["总消耗", "2091 kcal"],
        ["活动时长", "43分钟"],
        ["站立小时", "11小时"],
      ],
      [["999步", "85"]],
    ),
  ),
  activity,
);
const sleeping = fixture(
  [
    ["睡眠评分", "88分"],
    ["睡眠总时长", "7小时42分"],
    ["深睡", "1小时45分"],
    ["浅睡", "4小时30分"],
    ["快速眼动", "1小时27分"],
    ["清醒", "12分钟"],
    ["入睡时间", "23:08"],
    ["醒来时间", "07:02"],
  ],
  [["7小时42分", "0"]],
);
const cards = ["深睡比例，23% 正常", "浅睡比例，65% 偏高", "快速眼动比例，12% 正常",
  "呼吸质量，98分 正常", "平均心率变异性(HRV)，69毫秒", "入睡01:42", "醒来07:35"];
const expandedMetrics = cards.map(description => ({
  ...sleeping[0], text: "", description, resourceId: "health:id/sleep_expand_card",
}));
assert.deepEqual(parsePage("sleep", expandedMetrics), {
  deep_pct:23, light_pct:65, rem_pct:12, breathing_quality:98, sleep_hrv:69,
  bed_time:"01:42", wake_time:"07:35",
});
assert.deepEqual(parsePage("diet", fixture([["已记录餐次","2餐"],["食物记录条数","6条"]])), {meals:2,foods:6});
const expandedSleep = fixture([
  ["睡眠分析与建议", "79分"],
  ["清醒次数", "2次"],
]);
assert.equal(parsePage("sleep", fixture([["夜间睡眠", "5小时55分钟"],["总睡眠", "6小时59分钟｜零星小睡1小时4分钟"]])).total_minutes, 419);
assert.deepEqual(parsePage("sleep",fixture([["睡眠平均心率变异性","63毫秒"],["睡眠效率","95%"],["零星小睡","12分钟"]])),
  {sleep_hrv:63,efficiency_pct:95,nap_minutes:12});
assert.equal(parsePage("diet", fixture([["蛋白质", "86克21%"]])).protein_g, 86);
assert.equal(parsePage("sleep", expandedSleep).score, 79);
assert.equal(parsePage("sleep", expandedSleep).awake_count, 2);
assert.deepEqual(
  parsePage(
    "heart",
    fixture([
      ["心率范围", "43-99次/分钟"],
      ["静息心率", "44次/分钟"],
    ]),
  ),
  { min_bpm: 43, max_bpm: 99, resting_bpm: 44 },
);
assert.deepEqual(parsePage("sleep", sleeping), {
  score: 88,
  total_minutes: 462,
  deep_minutes: 105,
  light_minutes: 270,
  rem_minutes: 87,
  awake_minutes: 12,
  bed_time: "23:08",
  wake_time: "07:02",
});
assert.equal(
  parsePage("sleep", fixture([["睡眠评分", "7小时42分"]])).score,
  undefined,
);
assert.deepEqual(
  parsePage(
    "heart",
    fixture(
      [
        ["静息心率", "58 bpm"],
        ["心率区间", "52-146"],
        ["平均心率", "77次/分"],
        ["燃脂时长", "18分"],
        ["有氧时长", "9分钟"],
      ],
      [["52-146", "0"]],
    ),
  ),
  {
    resting_bpm: 58,
    min_bpm: 52,
    max_bpm: 146,
    avg_bpm: 77,
    fat_burn_minutes: 18,
    cardio_minutes: 9,
  },
);
assert.equal(
  parsePage("heart", fixture([["静息心率", "52-146"]])).resting_bpm,
  undefined,
);
const workout = fixture([
  ["今天", ""],
  ["户外跑步", ""],
  ["开始时间", "18:10"],
  ["运动时长", "38分钟"],
  ["距离", "5.42公里"],
  ["热量", "312千卡"],
  ["平均心率", "135 bpm"],
  ["最高心率", "155 bpm"],
]);
assert.deepEqual(parseWorkouts(workout, "2026-06-02"), [
  {
    date: "2026-06-02",
    data: {
      start_time: "18:10",
      type: "户外跑步",
      duration_minutes: 38,
      distance_km: 5.42,
      kcal: 312,
      avg_bpm: 135,
      max_bpm: 155,
    },
  },
]);
assert.deepEqual(
  parsePage(
    "diet",
    fixture([
      ["摄入热量", "1950大卡"],
      ["目标热量", "2100千卡"],
      ["碳水", "240克"],
      ["蛋白质", "92g"],
      ["脂肪", "65克"],
      ["早餐", "380"],
      ["午餐", "800"],
      ["晚餐", "620"],
      ["加餐", "150"],
      ["饮水量", "1800ml"],
    ]),
  ),
  {
    intake_kcal: 1950,
    target_kcal: 2100,
    carbs_g: 240,
    protein_g: 92,
    fat_g: 65,
    breakfast_kcal: 380,
    lunch_kcal: 800,
    dinner_kcal: 620,
    snack_kcal: 150,
    water_ml: 1800,
  },
);
assert.equal(sleeping[1].centerX, 60);
assert.equal(uiDate("12月31日", "2026-01-01"), "2025-12-31");
assert.equal(uiDate("昨天", "2026-01-01"), "2025-12-31");
const two = fixture([
  ["2026-06-02", ""],
  ["骑行", ""],
  ["开始时间", "19:33"],
  ["消耗", "350千卡"],
  ["2026-06-01", ""],
  ["户外跑步", ""],
  ["开始时间", "08:12"],
  ["消耗", "200千卡"],
]);
assert.deepEqual(
  parseWorkouts(two, "2026-06-02").map((r) => [
    r.date,
    r.data.type,
    r.data.kcal,
  ]),
  [
    ["2026-06-01", "户外跑步", 200],
  ],
);
const listWith12h = fixture([
  ["户外跑步", ""],
  ["12月13日", ""],
  ["下午9:26", ""],
  ["3.09", ""],
  ["公里", ""],
  ["00:16:09", ""],
]);
assert.deepEqual(parseWorkouts(listWith12h, "2026-12-13"), [
  {
    date: "2026-12-13",
    data: {
      type: "户外跑步",
      start_time: "21:26",
      duration_minutes: 16.15,
      distance_km: 3.09,
    },
  },
]);
const trackDetailFallback = fixture([
  ["户外跑步", ""],
  ["3.09", ""],
  ["公里", ""],
  ["2026年12月13日 下午9:26", ""],
  ["运动时长", "00:16:09"],
  ["消耗", "210千卡"],
  ["平均心率", "158 bpm"],
]);
assert.deepEqual(parseWorkoutDetail(trackDetailFallback), {
  date: "2026-12-13",
  data: {
    type: "户外跑步",
    start_time: "21:26",
    duration_minutes: 16.15,
    distance_km: 3.09,
    kcal: 210,
    avg_bpm: 158,
  },
});
for (const type of ["骑行","户外骑行","羽毛球","篮球","室内跑步","健走","游泳"]) {
  assert.equal(parseWorkoutDetail(workoutDetailNodes.map((n,i)=>i ? n : {...n,text:type})),undefined);
}
const filteredWorkouts = parseWorkouts(fixture([
  ["今天",""],["自由训练",""],["开始时间","12:11"],
  ["羽毛球",""],["开始时间","13:00"],["热量","777千卡"],
  ["跑步",""],["开始时间","14:00"],["距离","3公里"],
  ["篮球",""],["开始时间","15:00"],["热量","800千卡"],
]),"2026-06-02");
assert.deepEqual(filteredWorkouts.map(r=>[r.data.type,r.data.kcal]),[["力量训练",undefined],["户外跑步",undefined]]);
seedDemo(true);
const current = day(),
  from = day(-59);
assert.equal(records(from, current).length, 60);
upsert("daily_activity", current, { steps: 123 }, "manual");
upsert("daily_activity", current, { distance_km: 4 }, "adb");
const w = { type: "骑行", start_time: "09:00", kcal: 321 };
upsert("workouts", current, w, "manual");
upsert("workouts", current, { ...w, kcal: 300 }, "manual");
seedDemo();
assert.equal(records(current, current)[0].daily_activity?.active_kcal, null);
transaction(clearDemo);
seedDemo(true);
const rows = records(from, current);
assert.equal(rows.length, 1);
assert.equal(rows[0].daily_activity?.steps, 123);
assert.equal(rows[0].workouts.length, 1);
assert.equal(rows[0].workouts[0].kcal, 300);
assert.throws(() =>
  upsert("daily_diet", "2026-02-30", { protein_g: 3 }, "manual"),
);
assert.throws(() =>
  transaction(() => {
    upsert("daily_diet", current, { protein_g: 1 }, "manual");
    throw Error("rollback");
  }),
);
assert.equal(records(current, current)[0].daily_diet, undefined);
putSetting("cronEnabled", false);
assert.equal(settings().cronEnabled, false);
const pts = [
  { date: "2026-06-01", v: { a: 1, b: 3 } },
  { date: "2026-06-02", v: { a: 2, b: 2 } },
  { date: "2026-06-03", v: { a: 3, b: 1 } },
];
assert.equal(correlation(pts, "a", "b").r, -1);
assert.equal(correlation([pts[0]], "a", "b").r, null);
assert.equal(aggregate(pts, "week")[0].v.a, 2);
assert.equal(compare(rows.map(flatten), [], "steps").pct, null);
assert.equal(
  compare(
    [{ date: current, v: { steps: 20 } }],
    [{ date: current, v: { steps: 0 } }],
    "steps",
  ).pct,
  null,
);
// Exercise the same scheduled/manual entry point with a simulated device transport.
const { startSync: runSync } = await import("./collector/syncRunner");
const startSync = (trigger: "manual" | "scheduled") =>
  runSync(trigger, () => ({pushed:false,message:"测试快照已隔离"}));
const { logs } = await import("./db");
const home = fixture([
  ["健康", ""],
  ["步数", "7012步"],
  ["睡眠", ""],
  ["心率", ""],
  ["运动记录", ""],
  ["饮食", ""],
]);
assert.deepEqual(
  parsePage(
    "diet",
    fixture([
      ["总摄入", "1,649千卡"],
      ["早餐 151 千卡", ""],
      ["午餐 697 千卡", ""],
      ["晚餐 801 千卡", ""],
      ["碳水化合物 221 克 54%", ""],
      ["蛋白质 86 克 21%", ""],
      ["脂肪 47 克 25%", ""],
    ]),
  ),
  {
    intake_kcal: 1649,
    breakfast_kcal: 151,
    lunch_kcal: 697,
    dinner_kcal: 801,
    carbs_g: 221,
    protein_g: 86,
    fat_g: 47,
  },
);
const pages: Record<string, ReturnType<typeof fixture>> = {
  健康: home,
  睡眠: sleeping,
  心率: fixture([["静息心率", "59bpm"]]),
  运动记录: workout,
  饮食: fixture([
    ["摄入热量", "1890大卡"],
    ["碳水", "200克"],
    ["蛋白质", "90克"],
    ["脂肪", "60克"],
  ]),
};
let currentPage = "健康",
  online = false,
  throwOnBoot = false;
const power: string[] = [];
Object.assign(AdbClient.prototype, {
  async status() {
    return { online };
  },
  async power(action: string) {
    power.push(action);
  },
  async waitBoot() {
    if (throwOnBoot) throw Error("模拟启动超时");
  },
  async shell() {
    return "";
  },
  async nodes() {
    return pages[currentPage].map((n) => ({
      ...n,
      package: "com.huawei.health",
    }));
  },
  async tap(n: { text: string }) {
    currentPage = n.text;
  },
  async swipe() {},
  async back() {
    currentPage = "健康";
  },
});
async function waitJob() {
  for (let i = 0; i < 250; i++) {
    const log = logs()[0];
    if (log.status !== "running") return log;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("模拟巡检超时");
}
startSync("manual");
assert.throws(() => startSync("scheduled"));
const log = await waitJob();
assert.equal(log.status, "success", log.details);
assert.deepEqual(power, ["launch_player", "shutdown_player"]);
assert.equal(records(current, current)[0].daily_activity?.steps, 7012);
assert.equal(records(current, current)[0].daily_diet?.intake_kcal, 1890);
throwOnBoot = true;
power.length = 0;
startSync("manual");
assert.equal((await waitJob()).status, "error");
assert.deepEqual(power, ["launch_player", "shutdown_player"]);
online = true;
power.length = 0;
startSync("scheduled");
await waitJob();
assert.deepEqual(power, []);

// Regression test: 2-level "心脏健康 -> 查看全部心率数据" where "心脏健康" swallows hardware back and requires tapping top-left "返回", without swiping inside "心脏健康".
throwOnBoot = false;
pages["心脏健康"] = [
  {
    text: "",
    description: "返回",
    resourceId: "com.huawei.health:id/back",
    package: "com.huawei.health",
    bounds: "[24,80][112,168]",
    centerX: 68,
    centerY: 124,
  },
  ...fixture([
    ["心脏健康", ""],
    ["查看全部心率数据", ""],
  ]),
];
pages["查看全部心率数据"] = fixture([
  ["心率范围", "48-132次/分钟"],
  ["静息心率", "57次/分钟"],
]);
pages["健康"] = fixture([
  ["健康", ""],
  ["步数", "9100步"],
  ["睡眠", ""],
  ["心脏健康", ""],
  ["运动记录", ""],
  ["饮食", ""],
]);
let navStack = ["健康"];
let swipesOnHeartSecondary = 0;
Object.assign(AdbClient.prototype, {
  async nodes() {
    const active = navStack.at(-1) ?? "健康";
    return pages[active].map((n) => ({
      ...n,
      package: "com.huawei.health",
    }));
  },
  async tap(n: { text: string; description: string }) {
    if (n.description === "返回" || n.text === "返回") {
      if (navStack.length > 1) navStack.pop();
      return;
    }
    const target = n.text || n.description;
    if (target === "健康") {
      navStack = ["健康"];
    } else if (pages[target]) {
      navStack.push(target);
    }
  },
  async swipe() {
    if (navStack.at(-1) === "心脏健康") swipesOnHeartSecondary++;
  },
  async back() {
    // Simulate "心脏健康" mini-app chart swallowing hardware KEYCODE_BACK while 3rd-level "查看全部心率数据" pops normally
    if (navStack.at(-1) !== "心脏健康" && navStack.length > 1) {
      navStack.pop();
    }
  },
});
startSync("manual");
const nestedLog = await waitJob();
assert.equal(nestedLog.status, "success", nestedLog.details);
assert.equal(swipesOnHeartSecondary, 0, "不应在心脏健康二级页面发生上滑寻卡");
assert.equal(navStack.at(-1), "健康");
assert.equal(records(current, current)[0].daily_heart_rate?.resting_bpm, 57);
assert.equal(records(current, current)[0].daily_heart_rate?.min_bpm, 48);
assert.equal(records(current, current)[0].daily_heart_rate?.max_bpm, 132);
assert.equal(records(current, current)[0].daily_activity?.steps, 9100);

console.log("通过：模拟设备七步采集、心脏健康二级/三级菜单闭环退出、并发互斥、启动失败清理及已在线实例保护。");
db.close();
console.log(
  "通过：5 类 UIAutomator XML 全字段精确匹配、空间邻近与反例、60 天演示数据隔离、幂等写入、事务回滚、设置、聚合与相关性。",
);
