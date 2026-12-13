import { createHash } from "node:crypto";
import { basename, dirname } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { columns, validDate } from "../src/types/health";
import { historyColumns, historyKeys, textKeys, type History, type HistoryKey } from "../src/types/history";
import { db, liveRecords, records, saveHistory, transaction } from "./db";
import { dailyTables, projectedValue } from "./history";
import { exportSnapshot } from "./exportSnapshot";

// Parse CSV quoting before interpreting empty cells or converting numbers.
export function parseCsv(input: string) {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += c; i++; }
      else { quoted = false; closed = true; }
    } else if (c === "," || c === "\n") {
      row.push(field.trim());
      field = ""; closed = false;
      if (c === "\n") { if (row.length > 1 || row[0]) rows.push(row); row = []; }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw Error("CSV 引号格式错误");
    else field += c;
  }
  if (quoted) throw Error("CSV 引号未闭合");
  if (row.length || field || closed) rows.push([...row, field.trim()]);
  return rows;
}
function convert(key: HistoryKey, cell: string) {
  if (key === "bed_at" || key === "wake_at") {
    if (!/^\d{4}-\d\d-\d\d ([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(cell) || !validDate(cell.slice(0,10)))
      throw Error("无效的本地日期时间");
  }
  if (textKeys.has(key)) return cell;
  const n = Number(cell);
  if (!/^-?\d+(?:\.\d+)?$/.test(cell) || !Number.isFinite(n) ||
      (key !== "balance_kcal" && n < 0) ||
      ((key.endsWith("_pct") || key === "sleep_spo2" || key.endsWith("score")) && n > 100) ||
      ((key.endsWith("_count") || ["steps","hr_samples","meals","foods","missing_macro_foods"].includes(key)) && !Number.isSafeInteger(n)))
    throw Error("无效数值 " + cell);
  return n;
}

export function importHistory(input: string) {
  const [rawHeaders, ...rows] = parseCsv(input);
  const headers = rawHeaders?.map((header) =>
    header === "自由训练次数（次）" ? historyColumns.training_count
      : header === "自由训练时长（分钟）" ? historyColumns.training_minutes
        : header,
  );
  const expected = ["日期", ...Object.values(historyColumns)];
  if (!headers || headers.length !== expected.length || expected.some(h => !headers.includes(h)))
    throw Error("表头缺失、重复或含未知列，请核对字段映射");
  if (!rows.length) throw Error("CSV 无数据行");
  const positions = historyKeys.map(k => headers.indexOf(historyColumns[k]));
  const dateIndex = headers.indexOf("日期"), days = new Map<string, History>();
  const profile = Object.fromEntries(historyKeys.map(k => [k, {
    column: historyColumns[k], type: textKeys.has(k) ? (k.endsWith("_at") ? "local datetime" : "text") : "number",
    destination: "history."+k, present: 0, missing: 0, zero: 0, min: null as number|null, max: null as number|null,
  }]));
  for (const [index, row] of rows.entries()) {
    const date = row[dateIndex];
    if (row.length !== headers.length || !validDate(date)) throw Error(`第 ${index + 2} 行列数或日期无效`);
    const history = days.get(date) ?? {};
    for (const [i,k] of historyKeys.entries()) {
      const cell = row[positions[i]], p = profile[k];
      if (!cell) { p.missing++; continue; }
      let value;
      try { value = convert(k,cell); }
      catch (err) { throw Error(`${date} · ${p.column} · ${err}`); }
      if (history[k] != null && history[k] !== value) throw Error(`${date} 的重复行在 ${p.column} 上冲突`);
      history[k] = value;
      p.present++;
      if (typeof value === "number") {
        if (value === 0) p.zero++;
        p.min = Math.min(p.min ?? value,value); p.max = Math.max(p.max ?? value,value);
      }
    }
    days.set(date, history);
  }
  const dates = [...days.keys()].sort();
  const start = dates[0], end = dates.at(-1)!;
  const conflicts: {date:string; field:string; csv:unknown; retained:unknown; source:string}[] = [];
  let inserted = 0, extended = 0, unchanged = 0, overlap = 0, matched = 0, verifiedCells = 0;
  transaction(() => {
    const live = new Map(liveRecords(start,end).map(d => [d.date,d]));
    for (const [date, incoming] of days) {
      const row = db.prepare("SELECT payload FROM daily_history WHERE date=?").get(date);
      const previous: History = row ? JSON.parse(String(row.payload)) : {};
      const history = { ...previous };
      for (const key of historyKeys) {
        const v = incoming[key];
        if (v == null) continue;
        if (history[key] != null && history[key] !== v) throw Error(`${date} · ${historyColumns[key]} 与已归档 CSV 冲突，已撤销本次导入`);
        history[key] = v;
      }
      if (!row) inserted++;
      else if (Object.keys(previous).length !== Object.keys(history).length) extended++;
      else unchanged++;
      saveHistory(date, history);
      const d = live.get(date);
      if (!d) continue;
      if (dailyTables.some(t => d[t] && d[t]?.source !== "demo") || d.workouts.some(w => w.source !== "demo")) overlap++;
      for (const table of dailyTables) {
        const group = d[table];
        if (!group || group.source === "demo") continue;
        for (const field of columns[table]) {
          const observed = (group as Record<string,unknown>)[field], csv = projectedValue(incoming,field);
          if (csv == null || observed == null) continue;
          if (csv === observed) matched++;
          else conflicts.push({date, field: table+"."+field, csv, retained: observed, source: group.source});
        }
      }
    }
    const stored = new Map(records(start,end).map(d => [d.date,d.history]));
    for (const [date,h] of days) for (const key of historyKeys) {
      if (h[key] == null) continue;
      if (stored.get(date)?.[key] !== h[key]) throw Error(`回读校验失败 ${date} ${key}`);
      verifiedCells++;
    }
  });
  const hs = [...days.values()];
  const quality = {
    partialMacroDays: hs.filter(h => Number(h.missing_macro_foods) > 0).length,
    napOnlyDays: hs.filter(h => h.sleep_type === "仅零星小睡").length,
    sleepDurationMismatchDays: hs.filter(h => h.sleep_hours != null && h.night_minutes != null && h.nap_minutes != null &&
      Math.abs(Number(h.sleep_hours)*60-Number(h.night_minutes)-Number(h.nap_minutes)) > 1).length,
    energyBalanceMismatchDays: hs.filter(h => h.balance_kcal != null && h.intake_kcal != null && h.total_kcal != null &&
      Math.abs(Number(h.intake_kcal)-Number(h.total_kcal)-Number(h.balance_kcal)) > 1).length,
    heartRateOrderErrors: hs.filter(h => h.avg_bpm != null && h.min_bpm != null && h.max_bpm != null &&
      (Number(h.min_bpm)>Number(h.avg_bpm) || Number(h.avg_bpm)>Number(h.max_bpm))).length,
  };
  return { quality, rows:rows.length, dates:dates.length, start, end,
    missingCalendarDays:(Date.parse(end)-Date.parse(start))/86400000+1-dates.length,
    duplicateRows:rows.length-dates.length, inserted, extended, unchanged, overlap, matched,
    conflictCount:conflicts.length, conflicts, verifiedCells, profile };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , path, reportPath = "data/history-import-report.json"] = process.argv;
  if (!path) throw Error("用法：npm run import:history -- <CSV> [报告路径]");
  const bytes = readFileSync(path);
  const report = importHistory(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  const snapshot = exportSnapshot();
  mkdirSync(dirname(reportPath),{recursive:true});
  writeFileSync(reportPath, JSON.stringify({file:basename(path), sha256:createHash("sha256").update(bytes).digest("hex"), encoding:"UTF-8", ...report, snapshotDays:snapshot.count},null,2)+"\n");
  console.log(`${report.dates} 个日期，新增 ${report.inserted}，补全 ${report.extended}，未变 ${report.unchanged}，冲突 ${report.conflictCount}，快照 ${snapshot.count} 天。报告 ${reportPath}`);
}
