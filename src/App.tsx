import { dateOptions, periodStart } from "./utils/dateRange";
import PeriodSlider from "./components/PeriodSlider";
import SlidingSelector from "./components/SlidingSelector";
import DashboardSelect from "./components/DashboardSelect";
import { useEffect, useState, useRef } from "react";
import {
  Bike,
  Sun,
  Monitor,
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
  PanelLeft,
  Check,
  Clock3,
  Sparkles,
} from "lucide-react";
import { day, type Daily, type Log } from "./types/health";
import {
  aggregate,
  calendarPoints,
  flatten,
  withRideMetrics,
  average,
  num,
  type Point,
} from "./utils/analytics";
import { workoutDays } from "./utils/workouts";
import Cycling from "./components/Cycling";
import { byStart, type Ride } from "./utils/cycling";
import { api, isStaticMode, loadStaticSnapshot, loadRides } from "./utils/api";
import MultiMetricExplorer from "./components/MultiMetricExplorer";
import PeriodComparisonPanel from "./components/PeriodComparisonPanel";
import DomainCharts, { domains, type Domain } from "./components/DomainCharts";
import ManualEntryModal from "./components/ManualEntryModal";
import EmulatorSyncModal from "./components/EmulatorSyncModal";
import { EChartBox } from "./components/EChartBox";
import HealthAiPanel, { type HealthAiStatusState } from "./components/HealthAiPanel";
import { AiApiError, fetchAiHealth } from "./utils/aiApi";
import jyfoArtwork from "./assets/jyfo.jpg";
import { readTheme, applyTheme, useReducedMotion, type Theme } from "./appearance";

const sections = [
  ["overview", "核心指标总览", LayoutDashboard],
  ["explore", "多指标关联分析", ChartNoAxesCombined],
  ["compare", "双周期历史对比", Radar],
  ["sleep", "睡眠结构", Moon],
  ["heart", "心率区间", HeartPulse],
  ["sport", "运动消耗与明细", Footprints],
  ["diet", "饮食与营养平衡", Utensils],
  ["cycling", "骑行专项", Bike],
] as const;
function stored(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem("health.modules") ?? "null");
    if (Array.isArray(value)) {
      const enabled = value.filter((x) => sections.some(([id]) => id === x));
      if (!localStorage.getItem("health.modules.cycling") && !enabled.includes("cycling")) enabled.push("cycling");
      return enabled;
    }
  } catch {}
  return sections.map((s) => s[0]);
}
const cards = [
  ["steps", "日均步数", "步", Footprints, "#119d7e"],
  ["active_kcal", "日均活动消耗", "kcal", Flame, "#df8132"],
  ["score", "平均睡眠得分", "分", Moon, "#9670d6"],
  ["resting_bpm", "平均静息心率", "bpm", HeartPulse, "#de5874"],
] as const;
function AnimatedNumber({ value, digits }: { value: number | null; digits: number }) {
  const reduce = useReducedMotion();
  const current = useRef(0);
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    if (value === null || reduce) {
      current.current = value ?? 0;
      return;
    }
    const from = current.current, start = performance.now();
    let frame = 0;
    function step(now: number) {
      const progress = Math.min(1, (now - start) / 340);
      current.current = from + (value! - from) * (1 - (1 - progress) ** 3);
      setDisplay(current.current);
      if (progress < 1) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, reduce]);
  return <>{num(value === null || reduce ? value : display, digits)}</>;
}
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
            <AnimatedNumber value={average(points, k)} digits={k === "steps" ? 0 : 1} />{" "}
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
  const [theme, setTheme] = useState(readTheme);
  const [loading, setLoading] = useState(true);
  const reduced = useReducedMotion();
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => applyTheme(theme);
    update();
    media.addEventListener("change", update);
    try { localStorage.setItem("health.theme", theme); } catch {}
    return () => media.removeEventListener("change", update);
  }, [theme]);
  const [rides, setRides] = useState<Ride[]>([]), [rideError,setRideError] = useState(false);
  const [rawRows, R] = useState<Daily[]>([]),
    [demo, D] = useState(false),
    [ready, Ready] = useState(false),
    [windowN, W] = useState("month"),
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
    [snapshotTime, ST] = useState(""),
    [aiOpen, setAiOpen] = useState(false),
    [aiStatus, setAiStatus] = useState<HealthAiStatusState>({
      loading: !isStaticMode,
      health: null,
      error: null,
    });
  async function refreshAiStatus() {
    if (isStaticMode) {
      setAiStatus({ loading: false, health: null, error: null });
      return;
    }
    setAiStatus((prev) => ({ ...prev, loading: true }));
    try {
      const health = await fetchAiHealth();
      setAiStatus({ loading: false, health, error: null });
    } catch (e) {
      setAiStatus({
        loading: false,
        health: null,
        error: e instanceof AiApiError ? e.info : null,
      });
    }
  }
  const rows = rawRows.filter(d => d.history || [d.daily_activity,d.daily_diet,d.daily_heart_rate,d.daily_sleep,...d.workouts]
    .some(r => r && r.source !== "demo"));
  async function refresh() {
    void loadRides().then(data => {
      setRideError(false);
      setRides([...new Map(data.map(r => [r.id,r])).values()].sort(byStart));
    }).catch(() => setRideError(true));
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
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    if (!isStaticMode) void refreshAiStatus();
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("health.modules", JSON.stringify(modules));
      localStorage.setItem("health.modules.cycling","1");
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
  const start = windowN === "custom" ? customStart : periodStart(first,last,windowN);
  const all = rows.map(flatten),
    filtered = rows.filter((r) => r.date >= start && r.date <= end),
    points = filtered.map(flatten),
    availability = all.filter(p => p.date.slice(0,7) === last.slice(0,7)),
    timeline = calendarPoints(points, start < first ? first : start, end > last ? last : end),
    workouts = workoutDays(filtered, timeline, rides),
    chart = aggregate(timeline, grain);
  function openAi() {
    Mobile(false);
    setAiOpen(true);
    if (!isStaticMode && !aiStatus.health?.configured) {
      void refreshAiStatus();
    }
  }
  const aiDotTone = isStaticMode
    ? "muted"
    : aiStatus.health?.providerStatus === "ready"
      ? "good"
      : aiStatus.health?.providerStatus === "missing_key"
        ? "warn"
        : "off";
  function jump(id: string) {
    if (!modules.includes(id)) M([...modules, id]);
    A(id);
    Mobile(false);
    setTimeout(
      () =>
        document
          .getElementById(id)
          ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" }),
      50,
    );
  }
  return (
    <div className="shell">
      {mobile && (
        <button
          className="shade"
          aria-label="关闭导航"
          onClick={() => Mobile(false)}
        />
      )}
      <aside className={mobile ? "visible" : ""}>
        <div className="brand">
          <img className="brandmark" src={jyfoArtwork} width={54} height={54} alt="飞鸟插画" />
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
        <div className="navlabel">AI 洞察</div>
        <nav>
          <button
            className={`ai-nav-btn ${aiOpen ? "selected" : ""}`}
            onClick={openAi}
          >
            <Sparkles />
            <span>健康 AI 助手</span>
            <span className={`ai-dot ai-dot-${aiDotTone}`} aria-hidden="true" />
          </button>
        </nav>
        <div className="side-bottom">
          {!isStaticMode && <button onClick={() => Q("emu")}>
            <Settings2 />
            自动化配置
          </button>}
          <div className="dbstatus" title={snapshotTime ? "只读快照 · " + new Date(snapshotTime).toLocaleString("zh-CN") : undefined}>
            <span className="dot" />
            {isStaticMode ? (ready ? "历史快照已加载" : "等待读取快照") : (ready ? "本地数据库已连接" : "等待本地服务")}
            {demo && <small>含演示数据</small>}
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
          </span>
          <div className="top-tools">
            <button
              type="button"
              className={`ai-top-btn ${aiOpen ? "on" : ""}`}
              aria-haspopup="dialog"
              aria-expanded={aiOpen}
              onClick={openAi}
            >
              <Sparkles />
              <span>AI 助手</span>
              <span className={`ai-dot ai-dot-${aiDotTone}`} aria-hidden="true" />
            </button>
            <label className="theme-picker">
              {theme === "system" ? <Monitor /> : theme === "light" ? <Sun /> : <Moon />}
              <DashboardSelect aria-label="显示主题" value={theme} onValue={e => setTheme(e as Theme)}>
                <option value="system">跟随系统</option><option value="light">浅色模式</option><option value="dark">深色模式</option>
              </DashboardSelect>
            </label>
          <span className="local">
            <Clock3 />
            {day().replaceAll("-", " / ")}
          </span></div>
        </div>
        <div className="content">
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button onClick={() => N("")}>关闭</button>
            </div>
          )}
          <div className="filters">
            {!isStaticMode && <div className="actions">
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
            </div>}
            <div className="filterline">
              <span className="filterlabel">
                <CalendarDays />
                统计区间
              </span>
              <SlidingSelector label="统计区间" value={windowN}
                options={dateOptions}
                onChange={next => {
                  if (next === "custom" && windowN !== "custom") { S(start); E(end); }
                  W(next);
                }} />
            </div>
            <div className="filterline">
              <DashboardSelect
                aria-label="聚合粒度"
                value={grain}
                onValue={(e) => G(e)}
              >
                <option value="day">按日</option>
                <option value="week">按周均值</option>
                <option value="month">按月均值</option>
              </DashboardSelect>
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
            <PeriodSlider
              label="自定义统计区间"
              first={first}
              last={last}
              start={start}
              end={end}
              onChange={(nextStart, nextEnd) => {
                S(nextStart);
                E(nextEnd);
              }}
            />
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
          {loading ? <div role="status" aria-label="正在加载健康数据" className="kpis skeleton">{cards.map(([key]) => <article key={key} />)}</div> : <>
          {!points.length && (
            <p role="status">
              {!start || !end || start > end
                ? "请选择有效日期区间"
                : ready
                  ? "当前区间暂无数据"
                  : "暂时无法读取数据"}
            </p>
          )}
          {modules.includes("overview") && <Overview points={timeline} />}
          <div className="bento">
          {modules.includes("explore") && (
            <MultiMetricExplorer points={aggregate(withRideMetrics(timeline, workouts),grain)} availability={availability} />
          )}
          {modules.includes("compare") && (
            <PeriodComparisonPanel points={all} />
          )}
          {sections
            .filter(([id]) => id in domains)
            .filter(([id]) => modules.includes(id))
            .map(([id]) => (
              <DomainCharts
                key={id}
                kind={id as Domain}
                points={chart}
                days={timeline}
                rows={filtered}
                workouts={workouts}
              />
            ))}
          {modules.includes("cycling") && <Cycling rides={rides} error={rideError} />}
          </div></>}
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
      <HealthAiPanel
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        isStaticMode={isStaticMode}
        status={aiStatus}
        onRefreshStatus={() => void refreshAiStatus()}
        dateContext={rows.length > 0 ? { start, end } : undefined}
      />
    </div>
  );
}

