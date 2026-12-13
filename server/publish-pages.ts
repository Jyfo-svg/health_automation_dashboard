import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { exportSnapshot } from "./exportSnapshot";

function git(...args: string[]) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function gitPushWithRetry(maxAttempts = 3, delayMs = 5000) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      git("push");
      return;
    } catch (e) {
      lastError = e;
      if (attempt < maxAttempts) sleepSync(delayMs);
    }
  }
  throw lastError;
}

export function publishSnapshotToGitHub(): { pushed: boolean; message: string } {
  if (!existsSync(".git")) {
    const { count } = exportSnapshot();
    return {
      pushed: false,
      message: `已导出 ${count} 天快照（当前目录尚未初始化 Git 仓库）`,
    };
  }
  try {
    try {
      git("fetch", "origin");
      const behind = Number(git("rev-list", "--count", "HEAD..@{upstream}"));
      if (behind > 0) {
        git("pull", "--rebase", "--autostash");
      }
    } catch {}
    const { count } = exportSnapshot();
    if (existsSync("data/backfill-pending")) return {pushed:false, message:"本地历史回填待确认，已暂停自动推送"};
    // A local scheduled sync must not publish unrelated pending project commits.
    const ahead = git("log", "--format=", "--name-only", "@{upstream}..HEAD").split(/\s+/).filter(Boolean);
    if (ahead.some(path => path !== "public/data/health-snapshot.json"))
      return { pushed: false, message: "存在尚未发布的项目提交，快照已保存在本机" };
    git("add", "public/data/health-snapshot.json");
    const status = git("status", "--porcelain", "public/data/health-snapshot.json");
    if (!status) {
      if (Number(git("rev-list", "--count", "@{upstream}..HEAD")) === 0)
        return { pushed: false, message: "快照内容无变化" };
      gitPushWithRetry();
      return { pushed: true, message: "已推送上次待发布提交" };
    }
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    git("commit", "--only", "-m", `chore: update health snapshot (${stamp})`, "--", "public/data/health-snapshot.json");
    gitPushWithRetry();
    return {
      pushed: true,
      message: `已推送 ${count} 天健康快照至 GitHub，Pages 将自动更新`,
    };
  } catch (e) {
    return {
      pushed: false,
      message: `GitHub 自动推送未完成（不影响本地数据）: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const res = publishSnapshotToGitHub();
  console.log((res.pushed ? "🚀 " : "ℹ️ ") + res.message);
}
