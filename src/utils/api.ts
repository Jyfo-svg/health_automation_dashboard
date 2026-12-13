import type { Ride } from "./cycling";
import type { Daily } from "../types/health";

export const isStaticMode = import.meta.env.VITE_STATIC_MODE === "true";

export interface StaticSnapshot {
  exportedAt: string;
  hasDemo: boolean;
  records: Daily[];
}

export async function loadStaticSnapshot(): Promise<StaticSnapshot> {
  const res = await fetch(`./data/health-snapshot.json?t=${Date.now()}`);
  if (!res.ok) throw Error("未找到静态健康数据快照 (data/health-snapshot.json)");
  return (await res.json()) as StaticSnapshot;
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch("/api/" + path, {
    method,
    headers: method === "GET" ? {} : { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const json = await res.json();
  if (!res.ok) throw Error(json.error ?? "请求失败");
  return json;
}

export async function loadRides() {
  if (!isStaticMode) return api<Ride[]>("rides");
  const res = await fetch("./data/cycling-snapshot.json?t=" + Date.now());
  if (res.status === 404) return [];
  if (!res.ok) throw Error("读取骑行数据失败");
  return (await res.json()).rides as Ride[];
}
