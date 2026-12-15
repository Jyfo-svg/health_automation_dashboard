import { validDate } from "../../src/types/health";
import { units } from "./metrics";
import { ToolError, type Range, type Grain } from "./types";

type Field = { type: "string"; format?: "date"; enum?: string[] } | Schema;
export type Schema = {
  type: "object";
  properties: Record<string, Field>;
  required: string[];
  additionalProperties: false;
  oneOf?: { required: string[]; maxProperties: number }[];
};
const date: Field = { type: "string", format: "date" };
const metric: Field = { type: "string", enum: Object.keys(units) };
const grain: Field = { type: "string", enum: ["day", "week", "month"] };
const object = (properties: Schema["properties"], required: string[] = []): Schema =>
  ({ type: "object", properties, required, additionalProperties: false });
const dates = { start: date, end: date };
const period = object(dates, ["start", "end"]);
export const schemas = {
  day: {
    ...object({ date, startDate: date, endDate: date }),
    oneOf: [
      { required: ["date"], maxProperties: 1 },
      { required: ["startDate", "endDate"], maxProperties: 2 },
    ],
  },
  range: object(dates),
  cycling: object({ ...dates, grain }),
  trends: object({ ...dates, metric, grain }, ["metric"]),
  compare: object({ baseline: period, current: period, metric }, ["baseline", "current", "metric"]),
};
const invalid = (): never => { throw new ToolError("invalid_arguments"); };
export function today() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function check(field: Field, value: unknown, latest: string): void {
  if (field.type === "string") {
    if (typeof value !== "string" || field.enum && !field.enum.includes(value) ||
      field.format && (!validDate(value) || value.startsWith("0000") || value > latest)) invalid();
    return;
  }
  if (!value || typeof value !== "object" || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) invalid();
  const args = value as Record<string,unknown>;
  if (Object.keys(args).some(k => !Object.hasOwn(field.properties, k)) || field.required.some(k => !Object.hasOwn(args, k))) invalid();
  if (field.oneOf) {
    const keys = Object.keys(args);
    const matches = field.oneOf.filter(branch =>
      keys.length <= branch.maxProperties && branch.required.every(k => Object.hasOwn(args, k)));
    if (matches.length !== 1) invalid();
  }
  for (const [key, v] of Object.entries(args)) check(field.properties[key], v, latest);
}
export type Args = { range: Range; baseline?: Range; metric: string; grain: Grain };
export function validate(schema: Schema, args: unknown, limit: number): Args {
  const latest = today();
  check(schema, args, latest);
  const p = args as Partial<Range> & {
    date?: string; startDate?: string; endDate?: string;
    current?: Range; baseline?: Range; metric?: string; grain?: Grain;
  };
  function bounded(r: Partial<Range>): Range {
    const end = r.end ?? latest;
    const endMs = Date.parse(end);
    const first = new Date(endMs - (limit - 1) * 86400000);
    const start = r.start ?? (first.getUTCFullYear() < 1 ? "0001-01-01" : first.toISOString().slice(0,10));
    if (start > end || (endMs - Date.parse(start)) / 86400000 >= limit) invalid();
    return { start, end };
  }
  const requested = p.date !== undefined || p.startDate !== undefined
    ? { start: p.date ?? p.startDate, end: p.date ?? p.endDate }
    : p.current ?? p;
  return { range: bounded(requested),
    baseline: p.baseline && bounded(p.baseline), metric: p.metric ?? "", grain: p.grain ?? "day" };
}
