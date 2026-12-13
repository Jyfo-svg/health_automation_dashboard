import { useState } from "react";
import { Bike, ArrowDown, ArrowUp } from "lucide-react";
import { day } from "../types/health";
import { byStart, grouped, totals, type Ride } from "../utils/cycling";
import { num } from "../utils/analytics";
import { EChartBox, grid, xAxis, yAxis } from "./EChartBox";
import SlidingSelector from "./SlidingSelector";
import DashboardSelect from "./DashboardSelect";

const metrics = [
  ["km", "总里程", "km"],
  ["moving", "移动时长", "分钟"],
  ["ascent", "累计爬升", "m"],
  ["count", "骑行次数", "次"],
  ["kcal", "骑行热量", "kcal"],
  ["speed", "区间均速", "km/h"],
] as const;
type Key = (typeof metrics)[number][0];
const tabs = [
  { value: "date", label: "按日期" },
  { value: "ride", label: "单次骑行" },
];
const grains = [
  { value: "day", label: "日" },
  { value: "week", label: "周" },
  { value: "month", label: "月" },
];

export default function Cycling({ rides, error }: { rides: Ride[]; error: boolean }) {
  return (
    <section id="cycling" className="panel">
      {rides.length ? (
        <CyclingPanel rides={rides} />
      ) : (
        <div className="heading">
          <i>
            <Bike />
          </i>
          <h2>骑行专项</h2>
          {!error && <small>暂无 Strava 骑行记录</small>}
        </div>
      )}
      {error && <p role="alert">骑行数据加载失败，请刷新重试。</p>}
    </section>
  );
}

function CyclingPanel({ rides }: { rides: Ride[] }) {
  const first = rides[0].date,
    last = rides.at(-1)!.date;
  const [range, setRange] = useState<[string, string] | null>(null);
  const [view, setView] = useState("date"),
    [grain, setGrain] = useState("day");
  const [metric, setMetric] = useState<Key>("km");
  const [focus, setFocus] = useState(""),
    [selected, setSelected] = useState("");
  const [sort, setSort] = useState<"date" | "km" | "ascent">("date"),
    [desc, setDesc] = useState(true);
  const [start, end] = range ?? [first, last];
  const filtered = rides.filter((r) => r.date >= start && r.date <= end);
  const days = grouped(filtered),
    sum = totals(filtered);
  const groups = [...grouped(filtered, grain)].map(([date, items]) => ({ date, items, ...totals(items) }));
  const period = groups.find((g) => g.date === focus) ?? groups.at(-1);
  const [, title, unit] = metrics.find(([k]) => k === metric)!;
  function change(a: string, b: string) {
    setRange(a === first && b === last ? null : [a, b]);
    setFocus("");
    setSelected("");
  }
  const quick = [
    ["全部", first, last],
    ...[30, 90].map((n) => ["最近 " + n + " 天", day(1 - n, new Date(last + "T12:00:00")), last]),
    ...Array.from(new Set(rides.map((r) => r.date.slice(0, 4))), (y) => [
      y + " 年",
      y + "-01-01",
      y + "-12-31",
    ]),
  ];
  const list = (view === "date" ? (period?.items ?? []) : filtered).slice().sort((a, b) => {
    if (sort !== "date" && view === "ride") {
      const x = a[sort],
        y = b[sort];
      if (x == null || y == null) return x == null ? Number(y != null) : -1;
      if (x !== y) return desc ? y - x : x - y;
    }
    return view === "ride" && sort === "date" && desc ? byStart(b, a) : byStart(a, b);
  });
  const current = list.find((r) => r.id === selected) ?? list[0];
  return (
    <>
      <header>
        <div className="heading">
          <i>
            <Bike />
          </i>
          <h2>骑行专项</h2>
          <small>Strava</small>
        </div>
        <SlidingSelector label="骑行视图" value={view} options={tabs} onChange={setView} />
      </header>
      <div className="ride-range">
        <div className="ride-tools">
          <label>
            独立区间
            <input
              aria-label="骑行开始日期"
              type="date"
              value={start}
              min={first}
              max={end}
              onChange={(e) => {
                const a = e.target.value;
                if (a >= first && a <= end) change(a, end);
              }}
            />
          </label>
          <span className="ride-to">至</span>
          <input
            aria-label="骑行结束日期"
            type="date"
            min={start}
            max={last}
            value={end}
            onChange={(e) => {
              const b = e.target.value;
              if (b >= start && b <= last) change(start, b);
            }}
          />
        </div>
        <div className="ride-tools">
          {quick.map(([label, a, b]) => {
            const lo = a < first ? first : a,
              hi = b > last ? last : b;
            return (
              <button key={label} aria-pressed={lo === start && hi === end} onClick={() => change(lo, hi)}>
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="ride-stats">
        {metrics.map(([key, name, u]) => (
          <button
            key={key}
            aria-pressed={view === "date" && metric === key}
            onClick={() => {
              setMetric(key);
              setView("date");
            }}
          >
            <span>{name}</span>
            <strong>
              {num(sum[key], key === "km" ? 2 : 1)} <small>{u}</small>
            </strong>
          </button>
        ))}
      </div>
      <small className="ride-note">
        {days.size} 个骑行日 · 最近区间以 {last} 为止 · 均速按有效里程和对应移动时间计算
      </small>
      {!filtered.length ? (
        <p role="status">所选区间没有骑行记录</p>
      ) : (
        <>
          {view === "date" && period && (
            <>
              <div className="ride-line">
                <h3>{title}趋势</h3>
                <SlidingSelector
                  label="骑行汇总粒度"
                  value={grain}
                  options={grains}
                  onChange={(g) => {
                    setGrain(g);
                    setFocus("");
                    setSelected("");
                  }}
                />
              </div>
              <EChartBox
                label={"骑行" + title + "趋势"}
                height={248}
                onCategory={(i) => {
                  if (groups[i]) {
                    setFocus(groups[i].date);
                    setSelected("");
                  }
                }}
                option={{
                  grid: { ...grid, left: 55, right: 16, bottom: 38 },
                  tooltip: {
                    trigger: "axis",
                    valueFormatter: (v) => (typeof v === "number" ? num(v, 2) + " " + unit : "—"),
                  },
                  xAxis: {
                    ...xAxis(groups.map((g) => g.date)),
                    axisLabel: { hideOverlap: true, fontSize: 11 },
                  },
                  yAxis: { ...yAxis, name: unit, minInterval: metric === "count" ? 1 : undefined },
                  series: [
                    {
                      name: title,
                      type: "bar",
                      barMaxWidth: 32,
                      itemStyle: { borderRadius: [4, 4, 0, 0] },
                      data: groups.map((g) => ({
                        value: g[metric],
                        itemStyle: { color: period.date === g.date ? "#dc9345" : "#1aa184" },
                      })),
                    },
                  ],
                }}
              />
              <div className="ride-line">
                <DashboardSelect
                  value={period.date}
                  aria-label="查看骑行日期"
                  onValue={(v) => {
                    setFocus(v);
                    setSelected("");
                  }}
                >
                  {groups
                    .slice()
                    .reverse()
                    .map((g) => (
                      <option key={g.date} value={g.date}>
                        {g.date}
                        {grain === "week" ? " 起的一周" : ""}
                      </option>
                    ))}
                </DashboardSelect>
                <small>
                  {period.count} 次 · {num(period.km, 2)} km · {num(period.moving)} 分钟 · 爬升{" "}
                  {num(period.ascent)} m · {num(period.kcal)} kcal
                </small>
              </div>
            </>
          )}
          {view === "ride" && (
            <div className="ride-line">
              <h3>单次骑行 · {list.length} 次</h3>
              <div className="ride-tools">
                {(["date", "km", "ascent"] as const).map((key, i) => (
                  <button
                    key={key}
                    aria-pressed={sort === key}
                    onClick={() => {
                      setDesc(key === sort ? !desc : true);
                      setSort(key);
                      setSelected("");
                    }}
                  >
                    {["日期", "距离", "爬升"][i]}
                    {sort === key && (desc ? <ArrowDown size={14} /> : <ArrowUp size={14} />)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className={view === "date" && list.length <= 3 ? "ride-body compact" : "ride-body"}>
            <div className="table-wrap" key={view + sort + desc + start + end + focus + grain}>
              <table>
                <thead>
                  <tr>
                    {["开始时间", "距离 (km)", "移动 (分)", "爬升 (m)", "热量 (kcal)"].map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr
                      key={r.id}
                      className={current.id === r.id ? "ride-active" : ""}
                      onClick={() => setSelected(r.id)}
                    >
                      <td>
                        <button aria-pressed={current.id === r.id} onClick={() => setSelected(r.id)}>
                          {r.date} {r.start.slice(0, 5)}
                        </button>
                      </td>
                      <td>{num(r.km, 2)}</td>
                      <td>{num(r.moving)}</td>
                      <td>{num(r.ascent)}</td>
                      <td>{num(r.kcal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <RideDetail ride={current} />
          </div>
        </>
      )}
    </>
  );
}

function RideDetail({ ride: r }: { ride: Ride }) {
  const items: [string, number | null, string][] = [
    ["里程", r.km, "km"],
    ["爬升", r.ascent, "m"],
    ["全程耗时", r.elapsed, "分钟"],
    ["移动时间", r.moving, "分钟"],
    ["平均速度", r.speed, "km/h"],
    ["最高速度", r.peak, "km/h"],
    ["平均心率", r.hr, "bpm"],
    ["最高心率", r.maxHr, "bpm"],
    ["平均踏频", r.cadence, "rpm"],
    ["Strava 热量", r.kcal, "kcal"],
  ];
  return (
    <div className="ride-detail" aria-live="polite">
      <h3>
        {r.date} · {r.start.slice(0, 5)}
      </h3>
      <dl>
        {items.map(([label, n, unit]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {num(n, 2)} {n != null && <small>{unit}</small>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
