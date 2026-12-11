import { useEffect, useState } from "react";
import {
  Activity,
  LayoutDashboard,
  ChartNoAxesCombined,
  Radar,
  Moon,
  HeartPulse,
  Footprints,
  Utensils,
  Settings2,
  Plus,
  RefreshCw,
  CalendarDays,
  SlidersHorizontal,
  Flame,
  Database,
  PanelLeft,
  Watch,
  ChevronRight,
  Check,
  Layers3,
  Clock3,
} from "lucide-react";
import { day, type Daily, type Log } from "./types/health";
import {
  aggregate,
  calendarPoints,
  flatten,
  average,
  num,
  type Point,
} from "./utils/analytics";
import { api, isStaticMode, loadStaticSnapshot } from "./utils/api";
import MultiMetricExplorer from "./components/MultiMetricExplorer";
import PeriodComparisonPanel from "./components/PeriodComparisonPanel";
import HistoryTrends from "./components/HistoryTrends";
import DomainCharts, { type Domain } from "./components/DomainCharts";
import ManualEntryModal from "./components/ManualEntryModal";
import EmulatorSyncModal from "./components/EmulatorSyncModal";
import { EChartBox } from "./components/EChartBox";
const sections = [
  ["overview", "核心指标总览", LayoutDashboard],
  ["explore", "多指标关联分析", ChartNoAxesCombined],
  ["compare", "双周期历史对比", Radar],
  ["history", "历史指标趋势", ChartNoAxesCombined],
  ["sleep", "睡眠结构", Moon],
  ["heart", "心率区间", HeartPulse],
  ["sport", "运动消耗与明细", Footprints],
  ["diet", "饮食与营养平衡", Utensils],
] as const;
function stored(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem("health.modules") ?? "null");
    if (Array.isArray(value))
      return value.filter((x) => sections.some(([id]) => id === x));
  } catch {}
  return sections.map((s) => s[0]);
}
const cards = [
  ["steps", "日均步数", "步", Footprints, "#26deb4"],
  ["active_kcal", "日均活动消耗", "kcal", Flame, "#ffb56d"],
  ["score", "平均睡眠得分", "分", Moon, "#ad94ff"],
  ["resting_bpm", "平均静息心率", "bpm", HeartPulse, "#fa879c"],
] as const;
function Overview({ points }: { points: Point[] }) {
  return (
    <div className="kpis" id="overview">
      {cards.map(([k, label, unit, Icon, color]) => (
        <article key={k} style={{ "--accent": color } as React.CSSProperties}>
          <div className="kpi-label">
            <i>
              <Icon />
            </i>
            {label}
          </div>
          <div className="number">
            {num(average(points, k), k === "steps" ? 0 : 1)}{" "}
            <small>{unit}</small>
          </div>
          <EChartBox
            height={47}
            label={label + "趋势"}
            option={{
              color: [color],
              grid: { left: 0, right: 0, top: 4, bottom: 0 },
              xAxis: {
                type: "category",
                show: false,
                boundaryGap: false,
                data: points.map((p) => p.date),
              },
              yAxis: { type: "value", show: false, scale: true },
              tooltip: { show: false },
              series: [
                {
                  type: "line",
                  smooth: 0.36,
                  showSymbol: false,
                  lineStyle: { width: 1.8 },
                  areaStyle: {
                    color: {
                      type: "linear",
                      x: 0,
                      y: 0,
                      x2: 0,
                      y2: 1,
                      colorStops: [
                        { offset: 0, color: color + "44" },
                        { offset: 1, color: color + "05" },
                      ],
                    },
                  },
                  data: points.map((p) => p.v[k] ?? null),
                },
              ],
            }}
          />
        </article>
      ))}
    </div>
  );
}
export default function App() {
  const [rows, R] = useState<Daily[]>([]),
    [demo, D] = useState(false),
    [ready, Ready] = useState(false),
    [windowN, W] = useState("30"),
    [customStart, S] = useState(day(-29)),
    [customEnd, E] = useState(day()),
    [grain, G] = useState("day"),
    [modules, M] = useState(stored),
    [configure, C] = useState(false),
    [modal, Q] = useState(""),
    [notice, N] = useState(""),
    [sync, Y] = useState(false),
    [mobile, Mobile] = useState(false),
    [active, A] = useState("overview"),
    [snapshotTime, ST] = useState("");
  async function refresh() {
    try {
      if (isStaticMode) {
        const snap = await loadStaticSnapshot();
        R(snap.records ?? []);
        D(Boolean(snap.hasDemo));
        ST(snap.exportedAt ?? "");
        Ready(true);
        return;
      }
      const [data, status] = await Promise.all([
        api<Daily[]>("records"),
        api<{ hasDemo: boolean }>("health"),
      ]);
      R(data);
      D(status.hasDemo);
      Ready(true);
    } catch (e) {
      N(String(e));
      Ready(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("health.modules", JSON.stringify(modules));
    } catch {}
  }, [modules]);
  useEffect(() => {
    if (isStaticMode) return;
    let alive = true;
    let last = 0;
    async function check() {
      try {
        const log = (await api<Log[]>("sync/logs"))[0];
        if (!alive || !log) return;
        if (log.status === "running") {
          last = log.id;
          Y(true);
        } else if (last === log.id) {
          last = 0;
          Y(false);
          N(log.summary);
          void refresh();
        }
      } catch {}
    }
    void check();
    const t = setInterval(check, 3500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  async function trigger() {
    Y(true);
    N("正在连接模拟器…");
    try {
      const { id } = await api<{ id: number }>("sync/trigger", "POST");
      for (;;) {
        const l = (await api<Log[]>("sync/logs")).find((l) => l.id === id);
        if (l && l.status !== "running") {
          N(l.summary);
          await refresh();
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (e) {
      N(String(e));
    } finally {
      Y(false);
    }
  }
  const first = rows[0]?.date ?? day(), last = rows.at(-1)?.date ?? day();
  const end = windowN === "custom" ? customEnd : last;
  const start = windowN === "custom" ? customStart : windowN === "all" ? first : day(1-Number(windowN),new Date(last+"T12:00:00"));
  const all = rows.map(flatten),
    filtered = rows.filter((r) => r.date >= start && r.date <= end),
    points = filtered.map(flatten),
    timeline = calendarPoints(points, start < first ? first : start, end > last ? last : end),
    chart = aggregate(timeline, grain);
  function jump(id: string) {
    if (!modules.includes(id)) M([...modules, id]);
    A(id);
    Mobile(false);
    setTimeout(
      () =>
        document
          .getElementById(id)
          ?.scrollIntoView({ behavior: "smooth", block: "start" }),
      50,
    );
  }
  return (
    <div className="shell bg-slate-950">
      {mobile && (
        <button
          className="shade"
          aria-label="关闭导航"
          onClick={() => Mobile(false)}
        />
      )}
      <aside className={mobile ? "visible" : ""}>
        <div className="brand">
          <div className="brandmark">
            <Activity size={27} />
          </div>
          <div>
            <b>脉序</b>
            <small>PULSE STUDIO</small>
          </div>
        </div>
        <div className="navlabel">工作空间</div>
        <nav>
          <button
            className={active === "overview" ? "selected" : ""}
            onClick={() => jump("overview")}
          >
            <LayoutDashboard />
            健康总览
          </button>
          {sections.slice(1, 3).map(([id, label, Icon]) => (
            <button
              className={active === id ? "selected" : ""}
              key={id}
              onClick={() => jump(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        <div className="navlabel">专项分析</div>
        <nav>
          {sections.slice(3).map(([id, label, Icon]) => (
            <button
              key={id}
              className={active === id ? "selected" : ""}
              onClick={() => jump(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        <div className="side-bottom">
          {!isStaticMode && <button onClick={() => Q("emu")}>
            <Settings2 />
            自动化配置
          </button>}
          <div className="dbstatus">
            <span className="dot" />
            {isStaticMode ? (ready ? "历史快照已加载" : "等待读取快照") : (ready ? "本地数据库已连接" : "等待本地服务")}
          </div>
        </div>
      </aside>
      <main>
        <div className="top">
          <span>
            <button
              className="mobilebtn"
              aria-label="打开导航"
              onClick={() => Mobile(true)}
            >
              <PanelLeft />
            </button>
            <Layers3 />
            工作空间 <ChevronRight size={13} /> <b>健康总览</b>
          </span>
          <span className="local">
            <Clock3 />
            {day().replaceAll("-", " / ")}
          </span>
        </div>
        <div className="content">
          <div className="page-head">
            <div>
              <div className="eyebrow">
                <span />
                HEALTH DASHBOARD
              </div>
              <h1>健康数据总览</h1>
              <p>
                <Watch size={15} />
                华为运动手环 <span>·</span> 多维健康分析{" "}
                {demo && (
                  <em>
                    <Database size={11} />
                    含演示数据
                  </em>
                )}
              </p>
            </div>
            <div className="actions">
              {isStaticMode ? (
                <button
                  type="button"
                  disabled
                  title="GitHub Pages 静态只读模式，本机运行后可操作模拟器自动同步"
                >
                  <Clock3 />
                  云端只读快照
                  {snapshotTime
                    ? ` · ${new Date(snapshotTime).toLocaleString("zh-CN", {
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}`
                    : ""}
                </button>
              ) : (
                <>
                  <button onClick={() => Q("manual")}>
                    <Plus />
                    快捷补录
                  </button>
                  <button
                    title="模拟器自动化配置"
                    aria-label="模拟器自动化配置"
                    onClick={() => Q("emu")}
                  >
                    <Settings2 />
                  </button>
                  <button className="primary" disabled={sync} onClick={trigger}>
                    <RefreshCw className={sync ? "spin" : ""} />
                    {sync ? "同步中" : "立即同步手环"}
                  </button>
                </>
              )}
            </div>
          </div>
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button onClick={() => N("")}>关闭</button>
            </div>
          )}
          <div className="filters">
            <div className="filterline">
              <span className="filterlabel">
                <CalendarDays />
                统计区间
              </span>
              <div className="seg">
                {["7", "14", "30", "60", "90", "365", "all", "custom"].map((n) => (
                  <button
                    key={n}
                    className={windowN === n ? "on" : ""}
                    onClick={() => {
                      W(n);
                      if (n === "custom") {
                        S(start < first ? first : start);
                        E(end);
                      }
                    }}
                  >
                    {n === "custom" ? "自定义" : n === "all" ? "全部" : "近" + n + "天"}
                  </button>
                ))}
              </div>
            </div>
            <div className="filterline">
              <select
                aria-label="聚合粒度"
                value={grain}
                onChange={(e) => G(e.target.value)}
              >
                <option value="day">按日</option>
                <option value="week">按周均值</option>
                <option value="month">按月均值</option>
              </select>
              <button
                className={configure ? "on" : ""}
                onClick={() => C(!configure)}
              >
                <SlidersHorizontal />
                自定义看板
              </button>
            </div>
          </div>
          {windowN === "custom" && (
            <div className="dates">
              <input
                aria-label="开始日期"
                type="date"
                value={customStart}
                min={first} max={customEnd || last}
                onChange={(e) => S(e.target.value)}
              />
              至
              <input
                aria-label="结束日期"
                type="date"
                value={customEnd}
                min={customStart || first} max={last}
                onChange={(e) => E(e.target.value)}
              />
            </div>
          )}
          {configure && (
            <div className="pills">
              {sections.map(([id, label]) => (
                <button
                  aria-pressed={modules.includes(id)}
                  className={modules.includes(id) ? "on" : ""}
                  key={id}
                  onClick={() =>
                    M(
                      modules.includes(id)
                        ? modules.filter((m) => m !== id)
                        : [...modules, id],
                    )
                  }
                >
                  {modules.includes(id) && <Check />}
                  {label}
                </button>
              ))}
            </div>
          )}
          {modules.includes("overview") && (
            <div className="section-title">
              <span className="tick" />
              <h2>核心健康指标</h2>
              <small>
                {start.replaceAll("-", ".")} — {end.replaceAll("-", ".")}
              </small>
            </div>
          )}
          {!points.length && (
            <p role="status">
              {!start || !end || start > end
                ? "请选择有效日期区间"
                : ready
                  ? "当前区间暂无数据"
                  : "正在读取本地数据…"}
            </p>
          )}
          {modules.includes("overview") && <Overview points={timeline} />}
          {modules.includes("explore") && (
            <MultiMetricExplorer points={chart} />
          )}
          {modules.includes("compare") && (
            <PeriodComparisonPanel points={all} />
          )}
          {modules.includes("history") && <HistoryTrends chart={chart} days={timeline} />}
          {sections
            .slice(4)
            .filter(([id]) => modules.includes(id))
            .map(([id]) => (
              <DomainCharts
                key={id}
                kind={id as Domain}
                points={chart}
                days={timeline}
                rows={filtered}
              />
            ))}
          {!modules.length && <p>在「自定义看板」中选择要显示的模块。</p>}
        </div>
      </main>
      {modal === "manual" && (
        <ManualEntryModal
          close={() => Q("")}
          done={() => {
            void refresh();
            N("补录已保存");
          }}
        />
      )}
      {modal === "emu" && (
        <EmulatorSyncModal close={() => Q("")} done={refresh} />
      )}
    </div>
  );
}
