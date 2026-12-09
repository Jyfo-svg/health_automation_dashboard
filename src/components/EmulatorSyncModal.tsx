import { useEffect, useState } from "react";
import { defaults, type Log, type Settings } from "../types/health";
import { Modal } from "./Modal";
import { api } from "../utils/api";
export default function EmulatorSyncModal({
  close,
  done,
}: {
  close: () => void;
  done: () => void;
}) {
  const [s, S] = useState<Settings>(defaults),
    [ready, R] = useState(false),
    [tab, T] = useState("配置"),
    [message, M] = useState(""),
    [output, O] = useState(""),
    [logs, L] = useState<Log[]>([]),
    [busy, B] = useState(false);
  useEffect(() => {
    api<Settings>("settings")
      .then((v) => {
        S(v);
        R(true);
      })
      .catch((e) => M(String(e)));
  }, []);
  useEffect(() => {
    if (tab !== "日志") return;
    const fetchLogs = () =>
      api<Log[]>("sync/logs")
        .then(L)
        .catch((e) => M(String(e)));
    void fetchLogs();
    const id = setInterval(fetchLogs, 2000);
    return () => clearInterval(id);
  }, [tab]);
  async function run(fn: () => Promise<void>) {
    B(true);
    M("");
    try {
      await fn();
    } catch (e) {
      M(String(e));
    } finally {
      B(false);
    }
  }
  return (
    <Modal title="模拟器自动化配置" close={close}>
      <div className="seg">
        {["配置", "诊断", "日志", "演示数据"].map((t) => (
          <button
            key={t}
            className={tab === t ? "on" : ""}
            onClick={() => {
              T(t);
              M("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "配置" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              S(await api("settings", "PUT", s));
              M("已保存，定时任务已更新");
            });
          }}
        >
          {(
            [
              "mumuInstallDir",
              "adbAddress",
              "mumuInstanceIndex",
              "cronExpression",
            ] as const
          ).map((k, i) => (
            <label key={k}>
              {["MuMu 12 安装目录", "ADB 地址", "实例编号", "Cron 表达式"][i]}
              <input
                placeholder={
                  k === "mumuInstallDir" ? "留空自动探测" : undefined
                }
                value={s[k]}
                type={k === "mumuInstanceIndex" ? "number" : "text"}
                onChange={(e) =>
                  S({
                    ...s,
                    [k]:
                      k === "mumuInstanceIndex"
                        ? +e.target.value
                        : e.target.value,
                  })
                }
              />
            </label>
          ))}
          {(
            [
              "autoLaunchEmulator",
              "autoCloseEmulator",
              "cronEnabled",
              "debugSnapshots",
            ] as const
          ).map((k, i) => (
            <label className="check" key={k}>
              <input
                type="checkbox"
                checked={s[k]}
                onChange={(e) => S({ ...s, [k]: e.target.checked })}
              />
              {
                [
                  "离线时唤醒模拟器",
                  "完成后关闭本次唤醒的模拟器",
                  "启用定时同步",
                  "保存调试 XML 快照",
                ][i]
              }
            </label>
          ))}
          <button className="primary" disabled={!ready || busy}>
            保存配置
          </button>
        </form>
      )}
      {tab === "诊断" && (
        <>
          <div className="actions">
            {["status", "inspect"].map((r, i) => (
              <button
                disabled={busy}
                key={r}
                onClick={() =>
                  run(async () =>
                    O(JSON.stringify(await api("emulator/" + r), null, 2)),
                  )
                }
              >
                {["检测连接与安装状态", "嗅探当前屏幕节点"][i]}
              </button>
            ))}
            {(["launch_player", "shutdown_player"] as const).map(
              (action, i) => (
                <button
                  disabled={busy}
                  key={action}
                  onClick={() => {
                    if (i && !window.confirm("关闭当前配置的 MuMu 实例？"))
                      return;
                    void run(async () => {
                      await api("emulator/power", "POST", { action });
                      O(JSON.stringify(await api("emulator/status"), null, 2));
                      M(i ? "已执行关闭命令" : "模拟器已启动");
                    });
                  }}
                >
                  {i ? "关闭模拟器" : "启动模拟器"}
                </button>
              ),
            )}
          </div>
          <pre>{busy ? "读取中…" : output || "请选择诊断操作。"}</pre>
        </>
      )}
      {tab === "日志" && (
        <div>
          {logs.length ? (
            logs.map((l) => (
              <details key={l.id}>
                <summary>
                  {l.started_at.slice(0, 16).replace("T", " ")} UTC · {l.status}{" "}
                  · {l.summary}
                </summary>
                <pre>{l.details}</pre>
              </details>
            ))
          ) : (
            <p>暂无同步日志</p>
          )}
        </div>
      )}
      {tab === "演示数据" && (
        <>
          <p>管理最近 60 天的演示记录。手动补录与 ADB 记录会保留。</p>
          <div className="actions">
            {["seed", "clear"].map((v, i) => (
              <button
                disabled={busy}
                key={v}
                onClick={() =>
                  run(async () => {
                    await api("demo/" + v, "POST");
                    done();
                    M(i ? "已清空演示记录" : "演示数据已重置");
                  })
                }
              >
                {i ? "清空演示数据" : "重置演示数据"}
              </button>
            ))}
          </div>
        </>
      )}
      <p role="status">{message}</p>
    </Modal>
  );
}
