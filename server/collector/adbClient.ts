import { root } from "../paths";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";
import type { Settings } from "../../src/types/health";
export type UiNode = {
  text: string;
  description: string;
  resourceId: string;
  bounds: string;
  centerX: number;
  centerY: number;
  package: string;
};
export function decode(xml: string): UiNode[] {
  const tree = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    parseAttributeValue: false,
  }).parse(xml);
  if (!tree.hierarchy) throw Error("未获得有效的 UIAutomator 控件树");
  const result: UiNode[] = [];
  function visit(node: Record<string, unknown>) {
    const bounds = String(node.bounds ?? ""),
      m = bounds.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/);
    if (m && +m[3] > +m[1] && +m[4] > +m[2])
      result.push({
        text: String(node.text ?? ""),
        description: String(node["content-desc"] ?? ""),
        resourceId: String(node["resource-id"] ?? ""),
        package: String(node.package ?? ""),
        bounds,
        centerX: (+m[1] + +m[3]) / 2,
        centerY: (+m[2] + +m[4]) / 2,
      });
    for (const child of [node.node ?? []].flat())
      visit(child as Record<string, unknown>);
  }
  visit(tree.hierarchy);
  return result;
}
export const sleep = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, ms));
const exec = promisify(execFile);
export class AdbClient {
  adb: string;
  manager: string | undefined;
  constructor(readonly config: Settings) {
    const roots = [
      config.mumuInstallDir,
      ...["C", "D", "E"].flatMap((d) =>
        [
          "Program Files/Netease/MuMuPlayer-12.0",
          "Program Files/Netease/MuMu Player 12",
          "MuMuPlayer-12.0",
          "Program Files/Netease/MuMuPlayer",
        ].map((p) => d + ":/" + p),
      ),
    ].filter(Boolean);
    const find = (names: string[]) =>
      roots.flatMap((p) => names.map((n) => join(p, n))).find(existsSync);
    this.adb = find(["shell/adb.exe", "nx_main/adb.exe", "adb.exe"]) ?? "adb";
    this.manager = find([
      "shell/MuMuManager.exe",
      "nx_main/MuMuManager.exe",
      "MuMuManager.exe",
    ]);
  }
  async run(file: string, args: string[], timeout = 12000) {
    return (
      await exec(file, args, {
        timeout,
        windowsHide: true,
        maxBuffer: 12 * 1024 * 1024,
        encoding: "utf8",
      })
    ).stdout.trim();
  }
  cmd(...args: string[]) {
    return this.run(this.adb, ["-s", this.config.adbAddress, ...args]);
  }
  shell(...args: string[]) {
    return this.cmd("shell", ...args);
  }
  async connect() {
    await this.run(this.adb, ["connect", this.config.adbAddress]);
    return (await this.cmd("get-state")) === "device";
  }
  async status() {
    let online = false,
      installed = false,
      error = "";
    let adbPath = this.adb;
    try {
      if (this.adb === "adb")
        adbPath = (
          await this.run(process.platform === "win32" ? "where.exe" : "which", [
            "adb",
          ])
        ).split(/\r?\n/)[0];
      online = await this.connect();
      if (online)
        installed = (
          await this.shell("pm", "path", "com.huawei.health")
        ).includes("package:");
    } catch (e) {
      error = String(e);
    }
    return {
      adbPath,
      managerPath: this.manager ?? null,
      online,
      installed,
      error,
    };
  }
  power(action: "launch_player" | "shutdown_player") {
    if (!this.manager)
      throw Error("未找到 MuMuManager.exe，请配置 MuMu 安装目录");
    return this.run(
      this.manager,
      ["api", "-v", String(this.config.mumuInstanceIndex), action],
      30000,
    );
  }
  async waitBoot() {
    for (let i = 0; i < 40; i++) {
      try {
        if (
          (await this.connect()) &&
          (await this.shell("getprop", "sys.boot_completed")) === "1"
        )
          return;
      } catch {}
      await sleep(1500);
    }
    throw Error("模拟器启动超时");
  }
  async nodes() {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const dumpArgs =
          attempt === 0
            ? ["uiautomator", "dump", "/sdcard/hw_ui_dump.xml"]
            : ["uiautomator", "dump", "--compressed", "/sdcard/hw_ui_dump.xml"];
        await this.shell(...dumpArgs);
        const xml = await this.shell("cat", "/sdcard/hw_ui_dump.xml");
        const result = decode(xml);
        if (this.config.debugSnapshots) {
          mkdirSync(root+"data/debug", { recursive: true });
          writeFileSync(root+"data/debug/" + Date.now() + ".xml", xml);
        }
        return result;
      } catch (e) {
        lastError = e;
        if (attempt < 2) await sleep(450);
      }
    }
    throw lastError;
  }
  tap(n: UiNode) {
    return this.shell(
      "input",
      "tap",
      String(Math.round(n.centerX)),
      String(Math.round(n.centerY)),
    );
  }
  back() {
    return this.shell("input", "keyevent", "4");
  }
  async swipe(down: boolean) {
    const matches = [
        ...(await this.shell("wm", "size")).matchAll(/(\d+)x(\d+)/g),
      ],
      m = matches.at(-1);
    if (!m) throw Error("无法读取屏幕尺寸");
    const x = String(Math.round(+m[1] / 2)),
      a = String(Math.round(+m[2] * 0.28)),
      b = String(Math.round(+m[2] * 0.76));
    await this.shell("input", "swipe", x, down ? a : b, x, down ? b : a, "520");
  }
}
