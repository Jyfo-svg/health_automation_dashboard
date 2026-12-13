import { useState } from "react";
import { historyColumns } from "../types/history";
import { columns, day, type Table } from "../types/health";
import { workoutTypes } from "../utils/workouts";
import { Modal } from "./Modal";
import { api } from "../utils/api";
const names: Record<string, string> = {
  ...historyColumns,
  score: "睡眠得分",
  total_minutes: "睡眠总时长 (分)",
  deep_minutes: "深睡 (分)",
  light_minutes: "浅睡 (分)",
  rem_minutes: "快速眼动 (分)",
  awake_minutes: "清醒 (分)",
  awake_count: "清醒次数",
  bed_time: "入睡时间",
  wake_time: "醒来时间",
  resting_bpm: "静息心率",
  avg_bpm: "平均心率",
  min_bpm: "最低心率",
  max_bpm: "最高心率",
  fat_burn_minutes: "燃脂 (分)",
  cardio_minutes: "有氧 (分)",
  start_time: "开始时间",
  type: "运动项目",
  duration_minutes: "时长 (分)",
  distance_km: "距离 (km)",
  kcal: "热量 (kcal)",
  intake_kcal: "摄入热量 (kcal)",
  target_kcal: "目标热量 (kcal)",
  carbs_g: "碳水 (g)",
  protein_g: "蛋白质 (g)",
  fat_g: "脂肪 (g)",
  breakfast_kcal: "早餐 (kcal)",
  lunch_kcal: "午餐 (kcal)",
  dinner_kcal: "晚餐 (kcal)",
  snack_kcal: "加餐 (kcal)",
  water_ml: "饮水量 (ml)",
};
export default function ManualEntryModal({
  close,
  done,
}: {
  close: () => void;
  done: () => void;
}) {
  const [table, T] = useState<Table>("daily_diet"),
    [date, D] = useState(day()),
    [error, E] = useState(""),
    [busy, B] = useState(false);
  return (
    <Modal title="快捷补录" close={close}>
      <div className="seg">
        {Object.entries({
          daily_diet: "饮食",
          daily_sleep: "睡眠",
          daily_heart_rate: "心率",
          workouts: "运动",
        }).map(([k, v]) => (
          <button
            key={k}
            className={k === table ? "on" : ""}
            onClick={() => {
              T(k as Table);
              E("");
            }}
          >
            {v}
          </button>
        ))}
      </div>
      <form
        key={table}
        onSubmit={async (e) => {
          e.preventDefault();
          const data = Object.fromEntries(
            [...new FormData(e.currentTarget)]
              .filter(([, v]) => v !== "")
              .map(([k, v]) => [
                k,
                k === "type" || k.endsWith("_time") ? v : Number(v),
              ]),
          );
          B(true);
          try {
            await api("records/manual", "POST", { date, table, data });
            done();
            close();
          } catch (e) {
            E(String(e));
          } finally {
            B(false);
          }
        }}
      >
        <label>
          记录日期
          <input
            type="date"
            required
            value={date}
            onChange={(e) => D(e.target.value)}
          />
        </label>
        <div className="form-grid">
          {columns[table].map((k) => (
            <label key={k}>
              {names[k]}
              {k === "type" ? <select name={k} required defaultValue="">
                <option value="" disabled>选择运动项目</option>
                {workoutTypes.map(name=><option key={name}>{name}</option>)}
              </select> : <input
                name={k}
                type={k.endsWith("_time") ? "time" : "number"}
                min="0"
                step="any"
                required={k === "start_time"}
              />}
            </label>
          ))}
        </div>
        <p>只填写需要补录或修正的字段。</p>
        <div className="bad" role="alert">
          {error}
        </div>
        <button disabled={busy} className="primary">
          保存记录
        </button>
      </form>
    </Modal>
  );
}
