import { root } from "../paths";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export const models = ["deepseek-flash","deepseek-v4-pro"] as const;
export type Model = typeof models[number];
export type Config = { apiKey: string; standard: Model; complex: Model; validModels: boolean };
export function configuration(env: NodeJS.ProcessEnv = process.env, localPath = root + ".env.ai.local"): Config {
  const file = existsSync(localPath) ? parseEnv(readFileSync(localPath,"utf8")) : {};
  const get = (k: string) => (env[k] ?? file[k])?.trim();
  const standard = get("DEEPSEEK_MODEL") || models[0];
  const complex = get("DEEPSEEK_COMPLEX_MODEL") || models[1];
  const allowed = (s: string): s is Model => models.some(m => m === s);
  return { apiKey: get("DEEPSEEK_API_KEY") ?? "", standard: allowed(standard) ? standard : models[0],
    complex: allowed(complex) ? complex : models[1], validModels: allowed(standard) && allowed(complex) };
}

export function selectModel(config: Config, question: string, mode: "auto" | "standard" | "complex"): Model {
  if (mode !== "auto") return config[mode];
  const domains = [/睡眠|深睡|入睡/, /骑行|运动|训练/, /饮食|营养|热量/, /心率|血氧|HRV/i].filter(r => r.test(question)).length;
  const years = new Set(question.match(/(?:19|20)\d{2}(?=年|[-/])/g));
  const complex = domains >= 3 || years.size > 1 || /跨年|年度|全年|过去一年|近一年|多周期|多个周期|长期.*趋势|趋势.*长期|综合分析/.test(question);
  return complex ? config.complex : config.standard;
}
